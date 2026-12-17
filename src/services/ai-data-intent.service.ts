import mongoose from "mongoose";
import { Appointment } from "../models/appointment.model";
import { Transaction } from "../models/transaction.model";
import type { IUser } from "../models/user.model";

export type AccountDataIntentKind =
  | "appointments"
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

const APPOINTMENT_PATTERNS: RegExp[] = [
  /\bappointment(s)?\b/i,
  /\bbooking(s)?\b/i,
  /\bschedule(d)?\b/i,
  /\bupcoming\s+(visit|consultation|slot|booking|appointment)\b/i,
  /\bnext\s+(visit|consultation|booking|appointment)\b/i,
  /\bmy\s+(visit|consultation|slot|booking|appointment)\b/i,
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
  /\bmy\s+patients\b/i,
  /আয়/,
  /আয়/,
  /উপার্জন/,
];

const CROSS_ACCOUNT_PATTERNS: RegExp[] = [
  /\banother\s+(patient|user|person|doctor|account)\b/i,
  /\bother\s+(patient|user|person|account)('s|s)?\b/i,
  /\bsomeone\s+else('s)?\b/i,
  /\ball\s+(patients|users)('|\s+)(appointments|payments|bookings)\b/i,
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
  if (APPOINTMENT_PATTERNS.some((re) => re.test(message))) {
    intents.push("appointments");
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

  if (user.role === "patient") {
    const [appointments, transactions] = await Promise.all([
      Appointment.find({ patient: user._id })
        .sort({ date: 1, createdAt: -1 })
        .limit(8)
        .populate("doctor", "name department clinic"),
      Transaction.find({ patient: user._id })
        .sort({ createdAt: -1 })
        .limit(8),
    ]);

    if (appointments.length === 0) {
      lines.push("Patient Appointments: None found.");
      if (intents.includes("appointments")) {
        accountDetails.push("No appointments found for your account yet.");
      }
    } else {
      lines.push(`Patient Appointments (${appointments.length} shown):`);
      for (const appt of appointments) {
        const doc = appt.doctor as unknown as PopulatedRef | null;
        const docName = doc?.name || "Verified Specialist";
        const dept = doc?.department ? ` (${doc.department})` : "";
        const entry = `${formatIsoDate(appt.date)} at ${appt.slotTime} with ${docName}${dept} — Status: ${appt.status}, Payment: ${appt.paymentStatus}, Fee: ৳${appt.consultationFee}`;
        lines.push(`- ${entry}`);
        if (intents.includes("appointments") || intents.includes("payments")) {
          accountDetails.push(entry);
        }
      }
    }

    if (transactions.length === 0) {
      lines.push("Patient Payments/Transactions: None found.");
      if (intents.includes("payments")) {
        accountDetails.push("No completed payment transactions found for your account yet.");
      }
    } else {
      lines.push(`Patient Payments/Transactions (${transactions.length} shown):`);
      for (const tx of transactions) {
        const entry = `Payment ${tx.transactionId}: ৳${tx.amount} via ${tx.method} — ${tx.status} on ${formatIsoDate(tx.createdAt)}`;
        lines.push(`- ${entry}`);
        if (intents.includes("payments")) {
          accountDetails.push(entry);
        }
      }
    }
  } else if (user.role === "operator") {
    const doctorId = user._id as mongoose.Types.ObjectId;
    const now = new Date();
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0)
    );

    const [appointments, earningsRows] = await Promise.all([
      Appointment.find({ doctor: doctorId })
        .sort({ date: 1, createdAt: -1 })
        .limit(8)
        .populate("patient", "name"),
      Appointment.aggregate<{
        totalAppointments: number;
        completedCount: number;
        totalRevenue: number;
        monthlyRevenue: number;
      }>([
        { $match: { doctor: doctorId } },
        {
          $group: {
            _id: null,
            totalAppointments: { $sum: 1 },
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
      totalAppointments: 0,
      completedCount: 0,
      totalRevenue: 0,
      monthlyRevenue: 0,
    };

    const earningsSummary = `Total Appointments: ${stats.totalAppointments}, Completed: ${stats.completedCount}, Total Paid Revenue: ৳${stats.totalRevenue}, This Month Revenue: ৳${stats.monthlyRevenue}`;
    lines.push(`Operator Practice Earnings: ${earningsSummary}`);
    if (intents.includes("earnings") || intents.includes("payments")) {
      accountDetails.push(earningsSummary);
    }

    if (appointments.length === 0) {
      lines.push("Operator Appointments: None found.");
      if (intents.includes("appointments")) {
        accountDetails.push("No appointments scheduled for your doctor account yet.");
      }
    } else {
      lines.push(`Operator Appointments (${appointments.length} shown):`);
      for (const appt of appointments) {
        const pat = appt.patient as unknown as PopulatedRef | null;
        const patName = pat?.name || "Patient";
        const entry = `${formatIsoDate(appt.date)} at ${appt.slotTime} with ${patName} — Status: ${appt.status}, Payment: ${appt.paymentStatus}, Fee: ৳${appt.consultationFee}`;
        lines.push(`- ${entry}`);
        if (intents.includes("appointments")) {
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
