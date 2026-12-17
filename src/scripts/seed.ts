import mongoose from "mongoose";
import { connectDatabase } from "../config/db";
import { Appointment } from "../models/appointment.model";
import { User, type UserRole } from "../models/user.model";

interface SeedAccount {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  profileImage?: string;
  phone?: string;
  bio?: string;
  department?: string;
  clinic?: string;
  consultationFee?: number;
  location?: string;
  licenseNumber?: string;
  isVerified?: boolean;
  rating?: number;
  totalReviews?: number;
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
    phone: "+880 1711-204810",
    department: "Cardiology",
    clinic: "SafeCare Clinic, Dhaka",
    consultationFee: 800,
    location: "Dhaka",
    bio: "Senior interventional cardiologist with over 12 years of experience managing hypertension, coronary artery disease, and preventive heart care.",
    licenseNumber: "BMDC-A-48210",
    isVerified: true,
    rating: 4.8,
    totalReviews: 24,
  },
  {
    name: "SafeCare Patient",
    email: "patient@safecare.com",
    password: "Patient@1234",
    role: "patient",
    phone: "+880 1819-330214",
    bio: "SafeCare member using telehealth for routine family checkups and specialist consultations.",
  },
  {
    name: "Dr. Farhana Rahman",
    email: "farhana.rahman@safecare.com",
    password: "Doctor@1234",
    role: "operator",
    profileImage:
      "https://images.unsplash.com/photo-1594824476967-48c8b964273f?auto=format&fit=crop&w=400&q=80",
    phone: "+880 1712-519040",
    department: "Neurology",
    clinic: "NeuroCare Specialist Center, Dhaka",
    consultationFee: 1200,
    location: "Dhaka",
    bio: "Consultant neurologist specializing in migraine management, stroke rehabilitation, epilepsy, and nerve conduction diagnostics.",
    licenseNumber: "BMDC-A-51904",
    isVerified: true,
    rating: 4.9,
    totalReviews: 31,
  },
  {
    name: "Dr. Mahmudul Hasan",
    email: "mahmudul.hasan@safecare.com",
    password: "Doctor@1234",
    role: "operator",
    profileImage:
      "https://images.unsplash.com/photo-1622253692010-333f2da6031d?auto=format&fit=crop&w=400&q=80",
    phone: "+880 1811-437820",
    department: "Pediatrics",
    clinic: "Chattogram Children's Clinic",
    consultationFee: 600,
    location: "Chattogram",
    bio: "Pediatrician focused on newborn nutrition, childhood immunization schedules, and respiratory care for infants and school-age children.",
    licenseNumber: "BMDC-A-43782",
    isVerified: true,
    rating: 4.7,
    totalReviews: 19,
  },
  {
    name: "Dr. Nusrat Jahan",
    email: "nusrat.jahan@safecare.com",
    password: "Doctor@1234",
    role: "operator",
    profileImage:
      "https://images.unsplash.com/photo-1559839734-2b71ea197ec2?auto=format&fit=crop&w=400&q=80",
    phone: "+880 1715-551290",
    department: "Dermatology",
    clinic: "DermaCare & Laser Clinic, Dhaka",
    consultationFee: 900,
    location: "Dhaka",
    bio: "Board-certified dermatologist treating chronic eczema, acne, hair disorders, and evidence-based clinical skincare.",
    licenseNumber: "BMDC-A-55129",
    isVerified: true,
    rating: 4.8,
    totalReviews: 27,
  },
  {
    name: "Dr. Kamrul Ahsan",
    email: "kamrul.ahsan@safecare.com",
    password: "Doctor@1234",
    role: "operator",
    profileImage:
      "https://images.unsplash.com/photo-1537368910025-700350fe46c7?auto=format&fit=crop&w=400&q=80",
    phone: "+880 1814-394110",
    department: "Orthopedics",
    clinic: "Port City Orthopedic Center, Chattogram",
    consultationFee: 1500,
    location: "Chattogram",
    bio: "Orthopedic and sports injury specialist experienced in joint pain rehabilitation, spine care, and minimally invasive recovery plans.",
    licenseNumber: "BMDC-A-39411",
    isVerified: true,
    rating: 4.6,
    totalReviews: 15,
  },
  {
    name: "Dr. Sadia Afrin",
    email: "sadia.afrin@safecare.com",
    password: "Doctor@1234",
    role: "operator",
    profileImage:
      "https://images.unsplash.com/photo-1651008376811-b90baee60c1f?auto=format&fit=crop&w=400&q=80",
    phone: "+880 1718-602180",
    department: "General Medicine",
    clinic: "SafeCare Family Health, Dhaka",
    consultationFee: 500,
    location: "Dhaka",
    bio: "Internal medicine physician providing primary care, diabetes and thyroid management, preventive screenings, and telehealth follow-ups.",
    licenseNumber: "BMDC-A-60218",
    isVerified: true,
    rating: 4.9,
    totalReviews: 42,
  },
];

const seedUsers = async (): Promise<void> => {
  await connectDatabase();

  try {
    for (const account of SEED_ACCOUNTS) {
      const existing = await User.findOne({ email: account.email });

      if (existing) {
        // Ensure seeded demo doctor account has its complete verified profile
        if (
          account.email === "doctor@safecare.com" &&
          (!existing.isVerified || !existing.department)
        ) {
          existing.name = account.name;
          existing.profileImage = account.profileImage;
          existing.phone = account.phone;
          existing.bio = account.bio;
          existing.department = account.department;
          existing.clinic = account.clinic;
          existing.consultationFee = account.consultationFee;
          existing.location = account.location;
          existing.licenseNumber = account.licenseNumber;
          existing.isVerified = account.isVerified;
          existing.rating = account.rating;
          existing.totalReviews = account.totalReviews;
          await existing.save();
          console.log(
            `[SafeCare Seed] Updated verified specialist profile: ${account.email}`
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
      const existingAppointment = await Appointment.exists({
        patient: testPatient._id,
      });

      if (!existingAppointment) {
        const futureDate = new Date();
        futureDate.setDate(futureDate.getDate() + 3);
        futureDate.setHours(10, 0, 0, 0);

        await Appointment.create({
          patient: testPatient._id,
          doctor: testDoctor._id,
          date: futureDate,
          slotTime: "10:00 AM",
          status: "Confirmed",
          paymentStatus: "Unpaid",
          consultationFee: testDoctor.consultationFee ?? 800,
        });

        console.log(
          "[SafeCare Seed] Created sample Confirmed appointment for patient@safecare.com with doctor@safecare.com"
        );
      } else {
        console.log(
          "[SafeCare Seed] Skipped sample appointment: patient@safecare.com already has appointment(s)"
        );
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
