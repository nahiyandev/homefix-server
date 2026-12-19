import mongoose from "mongoose";
import { env } from "./env";

export type DatabaseStatus = "connected" | "disconnected";

export const getDatabaseStatus = (): DatabaseStatus => {
  return mongoose.connection.readyState === 1 ? "connected" : "disconnected";
};

export const checkDatabaseHealth = async (): Promise<DatabaseStatus> => {
  try {
    if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
      await connectDatabase({ exitOnFailure: false });
    }

    if (!mongoose.connection.db) {
      return "disconnected";
    }

    await mongoose.connection.db.admin().ping();
    return "connected";
  } catch {
    return "disconnected";
  }
};

export interface ConnectDatabaseOptions {
  exitOnFailure?: boolean;
}

export const connectDatabase = async (
  options: ConnectDatabaseOptions = {}
): Promise<void> => {
  const { exitOnFailure = true } = options;

  if (mongoose.connection.readyState === 1) {
    return;
  }

  const mongoUri = (process.env.MONGODB_URI || env.mongoUri || "").trim();

  if (!mongoUri) {
    const err = new Error(
      "[SafeCare] Database connection failed: MONGODB_URI is not set in .env"
    );
    console.error(err.message);
    if (exitOnFailure) {
      process.exit(1);
    }
    throw err;
  }

  try {
    await mongoose.connect(mongoUri);
    console.log("[SafeCare] Connected to MongoDB Atlas successfully.");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      `[SafeCare] Failed to connect to MongoDB Atlas: ${message}`
    );
    if (exitOnFailure) {
      process.exit(1);
    }
    throw error;
  }
};
