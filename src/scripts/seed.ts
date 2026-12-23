import mongoose from "mongoose";
import { connectDatabase } from "../config/db";
import { Booking } from "../models/Booking.model";
import { Category } from "../models/category.model";
import { Review } from "../models/review.model";
import { Slot } from "../models/slot.model";
import { Transaction } from "../models/transaction.model";
import { User, type UserRole } from "../models/user.model";
import { Wishlist } from "../models/wishlist.model";

// Legacy demo Provider accounts removed so the directory is 100% dynamic.
// Running the seed script deletes any of these accounts (and their attached
// slots, bookings, reviews, transactions, and wishlists)
// from an existing database.
const REMOVED_DEMO_Provider_EMAILS: string[] = [
  "farhana.rahman@HomeFix.com",
  "mahmudul.hasan@HomeFix.com",
  "nusrat.jahan@HomeFix.com",
  "kamrul.ahsan@HomeFix.com",
  "sadia.afrin@HomeFix.com",
  "rahim.uddin@HomeFix.com",
  "tasnim.chowdhury@HomeFix.com",
];

interface SeedAccount {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  category?: string;
  consultationFee?: number;
  location?: string;
  isVerified?: boolean;
}

// Keep ONLY the 3 documented test accounts for role login testing.
// The test Provider account starts unverified (isVerified: false) so it never
// appears in the public directory unless explicitly approved by an Admin.
const SEED_ACCOUNTS: SeedAccount[] = [
  {
    name: "HomeFix Admin",
    email: "admin@HomeFix.com",
    password: "Admin@1234",
    role: "admin",
  },
  {
    name: "HomeFix Provider",
    email: "Provider@HomeFix.com",
    password: "Provider@1234",
    role: "operator",
    category: "Electrical",
    consultationFee: 800,
    location: "Dhaka",
    isVerified: false,
  },
  {
    name: "HomeFix Customer",
    email: "Customer@HomeFix.com",
    password: "Customer@1234",
    role: "Customer",
  },
];

const SEED_CATEGORIES: Array<{ name: string; description: string }> = [
  {
    name: "Cleaning",
    description: "Home deep cleaning, kitchen and bathroom cleaning, sofa and carpet cleaning.",
  },
  {
    name: "Electrical",
    description: "Wiring, switch and socket repair, fan and light installation.",
  },
  {
    name: "Plumbing",
    description: "Pipe leakage repair, tap and sink fitting, water line work.",
  },
  {
    name: "AC Repair",
    description: "AC installation, gas refill, servicing and cooling repair.",
  },
  {
    name: "Painting",
    description: "Interior and exterior wall painting, color planning.",
  },
];

const seedDatabase = async (): Promise<void> => {
  await connectDatabase();

  try {
    // Delete legacy demo Provider accounts and any data attached to them
    const removedProviders = await User.find({
      email: { $in: REMOVED_DEMO_Provider_EMAILS },
    });

    for (const demoProvider of removedProviders) {
      const ProviderId = demoProvider._id;
      const relatedBookings = await Booking.find({ Provider: ProviderId })
        .select("_id")
        .lean();
      const BookingIds = relatedBookings.map((a) => a._id);

      const [
        slotRes,
        apptRes,
        reviewRes,
        txRes,
        wishlistRes,
      ] = await Promise.all([
        Slot.deleteMany({ Provider: ProviderId }),
        Booking.deleteMany({ Provider: ProviderId }),
        Review.deleteMany({
          $or: [
            { Provider: ProviderId },
            ...(BookingIds.length > 0
              ? [{ Booking: { $in: BookingIds } }]
              : []),
          ],
        }),
        Transaction.deleteMany({
          $or: [
            { Provider: ProviderId },
            ...(BookingIds.length > 0
              ? [{ Booking: { $in: BookingIds } }]
              : []),
          ],
        }),
        Wishlist.deleteMany({ Provider: ProviderId }),
      ]);

      await User.deleteOne({ _id: ProviderId });
      console.log(
        `[HomeFix Seed] Deleted demo Provider ${demoProvider.email} (slots: ${slotRes.deletedCount}, bookings: ${apptRes.deletedCount}, reviews: ${reviewRes.deletedCount}, transactions: ${txRes.deletedCount}, wishlists: ${wishlistRes.deletedCount})`
      );
    }

    if (removedProviders.length === 0) {
      console.log("[HomeFix Seed] No legacy demo Provider accounts found to delete.");
    }

    // Seed the 5 admin-managed service categories (idempotent)
    for (const cat of SEED_CATEGORIES) {
      const existingCat = await Category.findOne({
        name: new RegExp(
          `^${cat.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
          "i"
        ),
      });

      if (existingCat) {
        console.log(
          `[HomeFix Seed] Skipped existing service category: ${cat.name}`
        );
        continue;
      }

      await Category.create(cat);
      console.log(`[HomeFix Seed] Created service category: ${cat.name}`);
    }

    // Seed the 3 login test accounts (idempotent)
    for (const account of SEED_ACCOUNTS) {
      const existing = await User.findOne({ email: account.email });

      if (existing) {
        let needsSave = false;

        if (existing.phone) {
          existing.phone = undefined;
          needsSave = true;
        }
        if (existing.clinic) {
          existing.clinic = undefined;
          needsSave = true;
        }
        if (existing.licenseNumber) {
          existing.licenseNumber = undefined;
          needsSave = true;
        }
        if (existing.bio) {
          existing.bio = undefined;
          needsSave = true;
        }

        // Keep the test Provider account off the public directory (unverified)
        if (account.email === "Provider@HomeFix.com") {
          if (existing.name !== account.name) {
            existing.name = account.name;
            needsSave = true;
          }
          if (account.category && existing.category !== account.category) {
            existing.category = account.category;
            needsSave = true;
          }
          if (existing.profileImage) {
            existing.profileImage = undefined;
            needsSave = true;
          }
          if (existing.isVerified !== false) {
            existing.isVerified = false;
            needsSave = true;
          }
        }

        if (needsSave) {
          await existing.save();
          console.log(
            `[HomeFix Seed] Normalized test account: ${account.email} (${account.role})`
          );
          continue;
        }

        console.log(
          `[HomeFix Seed] Skipped existing account: ${account.email} (${account.role})`
        );
        continue;
      }

      await User.create(account);
      console.log(
        `[HomeFix Seed] Created account: ${account.email} (${account.role})`
      );
    }

    console.log("[HomeFix Seed] Seed completed successfully.");
  } finally {
    await mongoose.disconnect();
  }
};

void seedDatabase().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[HomeFix Seed] Failed: ${message}`);
  process.exit(1);
});
