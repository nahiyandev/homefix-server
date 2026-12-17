import mongoose from "mongoose";
import { connectDatabase } from "../config/db";
import { User, type UserRole } from "../models/user.model";

interface SeedAccount {
  name: string;
  email: string;
  password: string;
  role: UserRole;
}

const SEED_ACCOUNTS: SeedAccount[] = [
  {
    name: "SafeCare Admin",
    email: "admin@safecare.com",
    password: "Admin@1234",
    role: "admin",
  },
  {
    name: "Dr. SafeCare Demo",
    email: "doctor@safecare.com",
    password: "Doctor@1234",
    role: "operator",
  },
  {
    name: "SafeCare Patient",
    email: "patient@safecare.com",
    password: "Patient@1234",
    role: "patient",
  },
];

const seedUsers = async (): Promise<void> => {
  await connectDatabase();

  try {
    for (const account of SEED_ACCOUNTS) {
      const existing = await User.findOne({ email: account.email });

      if (existing) {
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

void seedUsers().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[SafeCare Seed] Failed: ${message}`);
  process.exit(1);
});
