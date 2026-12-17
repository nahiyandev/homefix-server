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

const allowedOrigins = parseAllowedOrigins(process.env.CLIENT_URL);
const primaryClientUrl = (
  process.env.CLIENT_URL?.split(",")[0]?.trim() || "http://localhost:3000"
).replace(/\/+$/, "");

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || "development",
  serverUrl: (
    process.env.SERVER_URL || `http://localhost:${Number(process.env.PORT) || 5000}`
  ).replace(/\/+$/, ""),
  clientUrl: primaryClientUrl,
  mongoUri: process.env.MONGODB_URI || "",
  jwtSecret: process.env.JWT_SECRET || "",
  googleClientId: process.env.GOOGLE_CLIENT_ID || "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
  imgbbApiKey: process.env.IMGBB_API_KEY || "",
  sslcommerzStoreId: process.env.SSLCOMMERZ_STORE_ID || "",
  sslcommerzStorePassword: process.env.SSLCOMMERZ_STORE_PASSWORD || "",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  geminiModel: process.env.GEMINI_MODEL || "gemini-2.5-flash",
  allowedOrigins,
};
