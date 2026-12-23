import mongoose from "mongoose";
import { Booking } from "../models/Booking.model";
import { Transaction } from "../models/transaction.model";
import type { IUser } from "../models/user.model";

export type AccountDataIntentKind =
  | "Bookings"
  | "payments"
  | "earnings"
  | "cross-account"
  | "none";

export interface RoleScopedAccountContext {
  hasIntent: boolean;
  intents: AccountDataIntentKind[];
  contextText: string;
  accountDetails: string[];
}

const Booking_PATTERNS: RegExp[] = [
  /\bBooking(s)?\b/i,
  /\bbooking(s)?\b/i,
  /\bschedule(d)?\b/i,
  /\bupcoming\s+(visit|consultation|slot|booking|Booking)\b/i,
  /\bnext\s+(visit|consultation|booking|Booking)\b/i,
  /\bmy\s+(visit|consultation|slot|booking|Booking)\b/i,
  /অ্যাপয়েন্টমেন্ট/,
  /অ্যাপয়েন্টমেন্ট/,
  /বুকিং/,
  /কখন/,
];

const PAYMENT_PATTERNS: RegExp[] = [
  /\bpayment(s)?\b/i,
  /\bpaid\b/i,
  /\bunpaid\b/i,
  /\binvoice(s)?\b/i,
  /\breceipt(s)?\b/i,
  /\btransaction(s)?\b/i,
  /\bbill(s|ing)?\b/i,
  /পেমেন্ট/,
  /টাকা/,
  /ইনভয়েস/,
];

const EARNINGS_PATTERNS: RegExp[] = [
  /\bearning(s)?\b/i,
  /\brevenue\b/i,
  /\bincome\b/i,
  /\bmy\s+Customers\b/i,
  /আয়/,
  /আয়/,
  /উপার্জন/,
];

const CROSS_ACCOUNT_PATTERNS: RegExp[] = [
  /\banother\s+(Customer|user|person|Provider|account)\b/i,
  /\bother\s+(Customer|user|person|account)('s|s)?\b/i,
  /\bsomeone\s+else('s)?\b/i,
  /\ball\s+(Customers|users)('|\s+)(Bookings|payments|bookings)\b/i,
  /অন্য\s*(রোগী|পেশেন্ট|ইউজার|কারো)/,
];

const formatIsoDate = (value: Date): string => {
  return value.toISOString().slice(0, 10);
};

export const detectAccountIntents = (message: string): AccountDataIntentKind[] => {
  const intents: AccountDataIntentKind[] = [];

  if (CROSS_ACCOUNT_PATTERNS.some((re) => re.test(message))) {
    intents.push("cross-account");
  }
  if (Booking_PATTERNS.some((re) => re.test(message))) {
    intents.push("Bookings");
  }
  if (PAYMENT_PATTERNS.some((re) => re.test(message))) {
    intents.push("payments");
  }
  if (EARNINGS_PATTERNS.some((re) => re.test(message))) {
    intents.push("earnings");
  }

  return intents;
};

interface PopulatedRef {
  _id: mongoose.Types.ObjectId;
  name?: string;
  department?: string;
  clinic?: string;
}

export const buildRoleScopedAccountContext = async (
  user: IUser,
  message: string
): Promise<RoleScopedAccountContext> => {
  const intents = detectAccountIntents(message);
  if (intents.length === 0) {
    return {
      hasIntent: false,
      intents: [],
      contextText: "",
      accountDetails: [],
    };
  }

  const lines: string[] = [
    `Signed-in user: ${user.name} (role: ${user.role})`,
  ];
  const accountDetails: string[] = [];

  if (intents.includes("cross-account")) {
    lines.push(
      "SECURITY NOTICE: The user appears to be asking about another account's private data. Refuse clearly and state you can only show records belonging to the signed-in account."
    );
  }

  if (user.role === "Customer") {
    const [Bookings, transactions] = await Promise.all([
      Booking.find({ Customer: user._id })
        .sort({ date: 1, createdAt: -1 })
        .limit(8)
        .populate("Provider", "name department clinic"),
      Transaction.find({ Customer: user._id })
        .sort({ createdAt: -1 })
        .limit(8),
    ]);

    if (Bookings.length === 0) {
      lines.push("Customer Bookings: None found.");
      if (intents.includes("Bookings")) {
        accountDetails.push("No Bookings found for your account yet.");
      }
    } else {
      lines.push(`Customer Bookings (${Bookings.length} shown):`);
      for (const appt of Bookings) {
        const doc = appt.Provider as unknown as PopulatedRef | null;
        const docName = doc?.name || "Verified Specialist";
        const dept = doc?.department ? ` (${doc.department})` : "";
        const entry = `${formatIsoDate(appt.date)} at ${appt.slotTime} with ${docName}${dept} — Status: ${appt.status}, Payment: ${appt.paymentStatus}, Fee: ৳${appt.consultationFee}`;
        lines.push(`- ${entry}`);
        if (intents.includes("Bookings") || intents.includes("payments")) {
          accountDetails.push(entry);
        }
      }
    }

    if (transactions.length === 0) {
      lines.push("Customer Payments/Transactions: None found.");
      if (intents.includes("payments")) {
        accountDetails.push("No completed payment transactions found for your account yet.");
      }
    } else {
      lines.push(`Customer Payments/Transactions (${transactions.length} shown):`);
      for (const tx of transactions) {
        const entry = `Payment ${tx.transactionId}: ৳${tx.amount} via ${tx.method} — ${tx.status} on ${formatIsoDate(tx.createdAt)}`;
        lines.push(`- ${entry}`);
        if (intents.includes("payments")) {
          accountDetails.push(entry);
        }
      }
    }
  } else if (user.role === "operator") {
    const ProviderId = user._id as mongoose.Types.ObjectId;
    const now = new Date();
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0)
    );

    const [Bookings, earningsRows] = await Promise.all([
      Booking.find({ Provider: ProviderId })
        .sort({ date: 1, createdAt: -1 })
        .limit(8)
        .populate("Customer", "name"),
      Booking.aggregate<{
        totalBookings: number;
        completedCount: number;
        totalRevenue: number;
        monthlyRevenue: number;
      }>([
        { $match: { Provider: ProviderId } },
        {
          $group: {
            _id: null,
            totalBookings: { $sum: 1 },
            completedCount: {
              $sum: { $cond: [{ $eq: ["$status", "Completed"] }, 1, 0] },
            },
            totalRevenue: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$status", "Completed"] },
                      { $eq: ["$paymentStatus", "Paid"] },
                    ],
                  },
                  "$consultationFee",
                  0,
                ],
              },
            },
            monthlyRevenue: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$status", "Completed"] },
                      { $eq: ["$paymentStatus", "Paid"] },
                      { $gte: ["$date", monthStart] },
                    ],
                  },
                  "$consultationFee",
                  0,
                ],
              },
            },
          },
        },
      ]),
    ]);

    const stats = earningsRows[0] ?? {
      totalBookings: 0,
      completedCount: 0,
      totalRevenue: 0,
      monthlyRevenue: 0,
    };

    const earningsSummary = `Total Bookings: ${stats.totalBookings}, Completed: ${stats.completedCount}, Total Paid Revenue: ৳${stats.totalRevenue}, This Month Revenue: ৳${stats.monthlyRevenue}`;
    lines.push(`Operator Practice Earnings: ${earningsSummary}`);
    if (intents.includes("earnings") || intents.includes("payments")) {
      accountDetails.push(earningsSummary);
    }

    if (Bookings.length === 0) {
      lines.push("Operator Bookings: None found.");
      if (intents.includes("Bookings")) {
        accountDetails.push("No Bookings scheduled for your Provider account yet.");
      }
    } else {
      lines.push(`Operator Bookings (${Bookings.length} shown):`);
      for (const appt of Bookings) {
        const pat = appt.Customer as unknown as PopulatedRef | null;
        const patName = pat?.name || "Customer";
        const entry = `${formatIsoDate(appt.date)} at ${appt.slotTime} with ${patName} — Status: ${appt.status}, Payment: ${appt.paymentStatus}, Fee: ৳${appt.consultationFee}`;
        lines.push(`- ${entry}`);
        if (intents.includes("Bookings")) {
          accountDetails.push(entry);
        }
      }
    }
  } else {
    // Admin scope: do not expose other users' private records inside chat
    const note =
      "Admin account detected. For platform-wide bookings, transactions, or user management, please use the Admin Dashboard (All Bookings / Transactions).";
    lines.push(note);
    accountDetails.push(note);
  }

  return {
    hasIntent: true,
    intents,
    contextText: lines.join("\n"),
    accountDetails,
  };
};
