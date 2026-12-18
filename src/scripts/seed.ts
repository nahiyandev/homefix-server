import mongoose from "mongoose";
import { connectDatabase } from "../config/db";
import { Department } from "../models/department.model";
import { User, type UserRole } from "../models/user.model";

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
