import dotenv from "dotenv";

dotenv.config();

const parseAllowedOrigins = (rawOrigins?: string): string[] => {
  const defaults = ["http://localhost:3000"];

  if (!rawOrigins) {
    return defaults;
  }

  const parsed = rawOrigins
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  return Array.from(new Set([...defaults, ...parsed]));
};

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || "development",
  mongoUri: process.env.MONGODB_URI || "",
  jwtSecret: process.env.JWT_SECRET || "",
  googleClientId: process.env.GOOGLE_CLIENT_ID || "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
  imgbbApiKey: process.env.IMGBB_API_KEY || "",
  allowedOrigins: parseAllowedOrigins(process.env.CLIENT_URL),
};
