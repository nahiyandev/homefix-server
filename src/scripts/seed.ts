import mongoose from "mongoose";
import { connectDatabase } from "../config/db";
import { Appointment } from "../models/appointment.model";
import { Department } from "../models/department.model";
import { Slot, type SlotMode } from "../models/slot.model";
import { User, type UserRole } from "../models/user.model";
import { getTodayUtcMidnight } from "../utils/time";

interface SeedAccount {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  profileImage?: string;
  bio?: string;
  department?: string;
  consultationFee?: number;
  location?: string;
  isVerified?: boolean;
}

const SEED_ACCOUNTS: SeedAccount[] = [
  {
    name: "SafeCare Admin",
    email: "admin@safecare.com",
    password: "Admin@1234",
    role: "admin",
  },
  {
    name: "Dr. Tariqul Islam",
    email: "doctor@safecare.com",
    password: "Doctor@1234",
    role: "operator",
    profileImage:
      "https://images.unsplash.com/photo-1612349317150-e413f6a5b16d?auto=format&fit=crop&w=400&q=80",
    department: "Cardiology",
    consultationFee: 800,
    location: "Dhaka",
    bio: "Demo Cardiology specialist account for previewing consultation booking, scheduling, and doctor dashboard workflows.",
    isVerified: true,
  },
  {
    name: "SafeCare Patient",
    email: "patient@safecare.com",
    password: "Patient@1234",
    role: "patient",
    bio: "Demo patient account for testing specialist discovery, appointment booking, payments, and dashboard features.",
  },
  {
    name: "Dr. Farhana Rahman",
    email: "farhana.rahman@safecare.com",
    password: "Doctor@1234",
    role: "operator",
    profileImage:
      "https://images.unsplash.com/photo-1594824476967-48c8b964273f?auto=format&fit=crop&w=400&q=80",
    department: "Neurology",
    consultationFee: 1200,
    location: "Dhaka",
    bio: "Demo Neurology specialist account for previewing consultation booking and schedule workflows.",
    isVerified: true,
  },
  {
    name: "Dr. Mahmudul Hasan",
    email: "mahmudul.hasan@safecare.com",
    password: "Doctor@1234",
    role: "operator",
    profileImage:
      "https://images.unsplash.com/photo-1622253692010-333f2da6031d?auto=format&fit=crop&w=400&q=80",
    department: "Pediatrics",
    consultationFee: 600,
    location: "Chattogram",
    bio: "Demo Pediatrics specialist account for previewing consultation booking and schedule workflows.",
    isVerified: true,
  },
  {
    name: "Dr. Nusrat Jahan",
    email: "nusrat.jahan@safecare.com",
    password: "Doctor@1234",
    role: "operator",
    profileImage:
      "https://images.unsplash.com/photo-1559839734-2b71ea197ec2?auto=format&fit=crop&w=400&q=80",
    department: "Dermatology",
    consultationFee: 900,
    location: "Dhaka",
    bio: "Demo Dermatology specialist account for previewing consultation booking and schedule workflows.",
    isVerified: true,
  },
  {
    name: "Dr. Kamrul Ahsan",
    email: "kamrul.ahsan@safecare.com",
    password: "Doctor@1234",
    role: "operator",
    profileImage:
      "https://images.unsplash.com/photo-1537368910025-700350fe46c7?auto=format&fit=crop&w=400&q=80",
    department: "Orthopedics",
    consultationFee: 1500,
    location: "Chattogram",
    bio: "Demo Orthopedics specialist account for previewing consultation booking and schedule workflows.",
    isVerified: true,
  },
  {
    name: "Dr. Sadia Afrin",
    email: "sadia.afrin@safecare.com",
    password: "Doctor@1234",
    role: "operator",
    profileImage:
      "https://images.unsplash.com/photo-1651008376811-b90baee60c1f?auto=format&fit=crop&w=400&q=80",
    department: "General Medicine",
    consultationFee: 500,
    location: "Dhaka",
    bio: "Demo General Medicine specialist account for previewing consultation booking and schedule workflows.",
    isVerified: true,
  },
  // Two unverified operators pending admin verification
  {
    name: "Dr. Rahim Uddin",
    email: "rahim.uddin@safecare.com",
    password: "Doctor@1234",
    role: "operator",
    department: "Orthopedics",
    consultationFee: 1000,
    location: "Dhaka",
    bio: "Demo Orthopedics operator account pending admin verification.",
    isVerified: false,
  },
  {
    name: "Dr. Tasnim Chowdhury",
    email: "tasnim.chowdhury@safecare.com",
    password: "Doctor@1234",
    role: "operator",
    department: "Dermatology",
    consultationFee: 900,
    location: "Chattogram",
    bio: "Demo Dermatology operator account pending admin verification.",
    isVerified: false,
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

const seedUsers = async (): Promise<void> => {
  await connectDatabase();

  try {
    // Seed the 6 managed departments (idempotent)
    for (const dept of SEED_DEPARTMENTS) {
      const existingDept = await Department.findOne({
        name: new RegExp(`^${dept.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
      });

      if (existingDept) {
        console.log(`[SafeCare Seed] Skipped existing department: ${dept.name}`);
        continue;
      }

      await Department.create(dept);
      console.log(`[SafeCare Seed] Created department: ${dept.name}`);
    }
    for (const account of SEED_ACCOUNTS) {
      const existing = await User.findOne({ email: account.email });

      if (existing) {
        let needsSave = false;

        // Clear any legacy invented credential/contact fields on seeded demo accounts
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
        if (account.bio && existing.bio !== account.bio) {
          existing.bio = account.bio;
          needsSave = true;
        }

        // Ensure seeded demo doctor account keeps its verified booking profile
        if (
          account.email === "doctor@safecare.com" &&
          (!existing.isVerified || !existing.department)
        ) {
          existing.name = account.name;
          existing.profileImage = account.profileImage;
          existing.department = account.department;
          existing.consultationFee = account.consultationFee;
          existing.location = account.location;
          existing.isVerified = account.isVerified;
          needsSave = true;
        }

        if (needsSave) {
          await existing.save();
          console.log(
            `[SafeCare Seed] Normalized demo profile: ${account.email} (${account.role})`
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

    // Seed one upcoming sample appointment for test patient if none exists yet
    const [testPatient, testDoctor] = await Promise.all([
      User.findOne({ email: "patient@safecare.com" }),
      User.findOne({ email: "doctor@safecare.com" }),
    ]);

    if (testPatient && testDoctor) {
      // Seed 4 sample slots for doctor@safecare.com across the next 4 days if none exist yet
      const existingSlots = await Slot.find({ doctor: testDoctor._id }).sort({
        date: 1,
      });

      const todayUtc = getTodayUtcMidnight();
      const dayMs = 24 * 60 * 60 * 1000;
      let seededSlots = existingSlots;

      if (existingSlots.length === 0) {
        const sampleSlotDefs: Array<{
          dayOffset: number;
          startTime: string;
          endTime: string;
          fee: number;
          mode: SlotMode;
        }> = [
          {
            dayOffset: 1,
            startTime: "09:30 AM",
            endTime: "10:00 AM",
            fee: testDoctor.consultationFee ?? 800,
            mode: "Online",
          },
          {
            dayOffset: 2,
            startTime: "03:00 PM",
            endTime: "03:30 PM",
            fee: testDoctor.consultationFee ?? 800,
            mode: "In-Person",
          },
          {
            dayOffset: 3,
            startTime: "10:00 AM",
            endTime: "10:30 AM",
            fee: testDoctor.consultationFee ?? 800,
            mode: "In-Person",
          },
          {
            dayOffset: 4,
            startTime: "04:00 PM",
            endTime: "04:30 PM",
            fee: testDoctor.consultationFee ?? 800,
            mode: "Online",
          },
        ];

        seededSlots = await Slot.insertMany(
          sampleSlotDefs.map((def) => ({
            doctor: testDoctor._id,
            date: new Date(todayUtc.getTime() + def.dayOffset * dayMs),
            startTime: def.startTime,
            endTime: def.endTime,
            fee: def.fee,
            mode: def.mode,
            isBooked: false,
          }))
        );

        console.log(
          `[SafeCare Seed] Created ${seededSlots.length} sample slots for doctor@safecare.com`
        );
      } else {
        console.log(
          `[SafeCare Seed] Skipped sample slots: doctor@safecare.com already has ${existingSlots.length} slot(s)`
        );
      }

      const targetSlot =
        seededSlots.find((s) => s.startTime === "10:00 AM") ?? seededSlots[0];

      const existingAppointment = await Appointment.findOne({
        patient: testPatient._id,
        doctor: testDoctor._id,
      });

      if (!existingAppointment) {
        const apptDate =
          targetSlot?.date ?? new Date(todayUtc.getTime() + 3 * dayMs);

        await Appointment.create({
          patient: testPatient._id,
          doctor: testDoctor._id,
          ...(targetSlot ? { slot: targetSlot._id } : {}),
          date: apptDate,
          slotTime: targetSlot?.startTime ?? "10:00 AM",
          status: "Pending",
          paymentStatus: "Unpaid",
          consultationFee: testDoctor.consultationFee ?? 800,
        });

        if (targetSlot && !targetSlot.isBooked) {
          targetSlot.isBooked = true;
          await targetSlot.save();
        }

        console.log(
          "[SafeCare Seed] Created sample Pending + Unpaid appointment for patient@safecare.com with doctor@safecare.com"
        );
      } else {
        let updatedExisting = false;

        if (targetSlot && !existingAppointment.slot) {
          existingAppointment.slot = targetSlot._id as mongoose.Types.ObjectId;
          existingAppointment.date = targetSlot.date;
          existingAppointment.slotTime = targetSlot.startTime;
          updatedExisting = true;

          if (!targetSlot.isBooked) {
            targetSlot.isBooked = true;
            await targetSlot.save();
          }
        }

        if (
          existingAppointment.status === "Confirmed" &&
          existingAppointment.paymentStatus !== "Paid"
        ) {
          existingAppointment.status = "Pending";
          updatedExisting = true;
        }

        if (updatedExisting) {
          await existingAppointment.save();
          console.log(
            "[SafeCare Seed] Normalized existing sample appointment to Pending + Unpaid"
          );
        } else {
          console.log(
            "[SafeCare Seed] Skipped sample appointment: patient@safecare.com already has valid appointment(s)"
          );
        }
      }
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
