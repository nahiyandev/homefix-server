import mongoose from "mongoose";
import { connectDatabase } from "../config/db";
import { Appointment } from "../models/appointment.model";
import { Department } from "../models/department.model";
import { Prescription } from "../models/prescription.model";
import { Review } from "../models/review.model";
import { Slot } from "../models/slot.model";
import { Transaction } from "../models/transaction.model";
import { User, type UserRole } from "../models/user.model";
import { Wishlist } from "../models/wishlist.model";

// Legacy demo doctor accounts removed so the directory is 100% dynamic.
// Running the seed script deletes any of these accounts (and their attached
// slots, appointments, prescriptions, reviews, transactions, and wishlists)
// from an existing database.
const REMOVED_DEMO_DOCTOR_EMAILS: string[] = [
  "farhana.rahman@safecare.com",
  "mahmudul.hasan@safecare.com",
  "nusrat.jahan@safecare.com",
  "kamrul.ahsan@safecare.com",
  "sadia.afrin@safecare.com",
  "rahim.uddin@safecare.com",
  "tasnim.chowdhury@safecare.com",
];

interface SeedAccount {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  department?: string;
  consultationFee?: number;
  location?: string;
  isVerified?: boolean;
}

// Keep ONLY the 3 documented test accounts for role login testing.
// The test doctor account starts unverified (isVerified: false) so it never
// appears in the public directory unless explicitly approved by an Admin.
const SEED_ACCOUNTS: SeedAccount[] = [
  {
    name: "SafeCare Admin",
    email: "admin@safecare.com",
    password: "Admin@1234",
    role: "admin",
  },
  {
    name: "SafeCare Doctor",
    email: "doctor@safecare.com",
    password: "Doctor@1234",
    role: "operator",
    department: "Cardiology",
    consultationFee: 800,
    location: "Dhaka",
    isVerified: false,
  },
  {
    name: "SafeCare Patient",
    email: "patient@safecare.com",
    password: "Patient@1234",
    role: "patient",
  },
];

const SEED_DEPARTMENTS: Array<{ name: string; description: string }> = [
  {
    name: "Cardiology",
    description: "Heart health, blood pressure, and preventive cardiac care.",
  },
  {
    name: "Neurology",
    description: "Migraine, nerve disorders, and neurological consultations.",
  },
  {
    name: "Pediatrics",
    description: "Infant nutrition, vaccinations, and child healthcare.",
  },
  {
    name: "Dermatology",
    description: "Clinical skin, allergy, and hair health specialists.",
  },
  {
    name: "Orthopedics",
    description: "Joint, bone, spine, and sports injury rehabilitation.",
  },
  {
    name: "General Medicine",
    description: "Primary care, diabetes, fever, and routine checkups.",
  },
];

const seedDatabase = async (): Promise<void> => {
  await connectDatabase();

  try {
    // Delete legacy demo doctor accounts and any data attached to them
    const removedDoctors = await User.find({
      email: { $in: REMOVED_DEMO_DOCTOR_EMAILS },
    });

    for (const demoDoctor of removedDoctors) {
      const doctorId = demoDoctor._id;
      const relatedAppointments = await Appointment.find({ doctor: doctorId })
        .select("_id")
        .lean();
      const appointmentIds = relatedAppointments.map((a) => a._id);

      const [
        slotRes,
        apptRes,
        rxRes,
        reviewRes,
        txRes,
        wishlistRes,
      ] = await Promise.all([
        Slot.deleteMany({ doctor: doctorId }),
        Appointment.deleteMany({ doctor: doctorId }),
        Prescription.deleteMany({
          $or: [
            { doctor: doctorId },
            ...(appointmentIds.length > 0
              ? [{ appointment: { $in: appointmentIds } }]
              : []),
          ],
        }),
        Review.deleteMany({
          $or: [
            { doctor: doctorId },
            ...(appointmentIds.length > 0
              ? [{ appointment: { $in: appointmentIds } }]
              : []),
          ],
        }),
        Transaction.deleteMany({
          $or: [
            { doctor: doctorId },
            ...(appointmentIds.length > 0
              ? [{ appointment: { $in: appointmentIds } }]
              : []),
          ],
        }),
        Wishlist.deleteMany({ doctor: doctorId }),
      ]);

      await User.deleteOne({ _id: doctorId });
      console.log(
        `[SafeCare Seed] Deleted demo doctor ${demoDoctor.email} (slots: ${slotRes.deletedCount}, appointments: ${apptRes.deletedCount}, prescriptions: ${rxRes.deletedCount}, reviews: ${reviewRes.deletedCount}, transactions: ${txRes.deletedCount}, wishlists: ${wishlistRes.deletedCount})`
      );
    }

    if (removedDoctors.length === 0) {
      console.log("[SafeCare Seed] No legacy demo doctor accounts found to delete.");
    }

    // Seed the 6 admin-managed departments (idempotent)
    for (const dept of SEED_DEPARTMENTS) {
      const existingDept = await Department.findOne({
        name: new RegExp(
          `^${dept.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
          "i"
        ),
      });

      if (existingDept) {
        console.log(
          `[SafeCare Seed] Skipped existing department: ${dept.name}`
        );
        continue;
      }

      await Department.create(dept);
      console.log(`[SafeCare Seed] Created department: ${dept.name}`);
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

        // Keep the test doctor account off the public directory (unverified)
        if (account.email === "doctor@safecare.com") {
          if (existing.name !== account.name) {
            existing.name = account.name;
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
            `[SafeCare Seed] Normalized test account: ${account.email} (${account.role})`
          );
          continue;
        }

        console.log(
          `[SafeCare Seed] Skipped existing account: ${account.email} (${account.role})`
        );
        continue;
      }

      await User.create(account);
      console.log(
        `[SafeCare Seed] Created account: ${account.email} (${account.role})`
      );
    }

    console.log("[SafeCare Seed] Seed completed successfully.");
  } finally {
    await mongoose.disconnect();
  }
};

void seedDatabase().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[SafeCare Seed] Failed: ${message}`);
  process.exit(1);
});
