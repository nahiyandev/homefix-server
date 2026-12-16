import mongoose from "mongoose";
import { env } from "./env";

export type DatabaseStatus = "connected" | "disconnected";

export const getDatabaseStatus = (): DatabaseStatus => {
  return mongoose.connection.readyState === 1 ? "connected" : "disconnected";
};

export const connectDatabase = async (): Promise<void> => {
  if (!env.mongoUri) {
    console.error(
      "[SafeCare] Database connection failed: MONGODB_URI is not set in .env"
    );
    process.exit(1);
  }

  try {
    await mongoose.connect(env.mongoUri);
    console.log("[SafeCare] Connected to MongoDB Atlas successfully.");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      `[SafeCare] Failed to connect to MongoDB Atlas: ${message}`
    );
    process.exit(1);
  }
};
