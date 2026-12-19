import dotenv from "dotenv";

dotenv.config();

const normalizeOrigin = (origin: string): string =>
  origin.trim().replace(/\/+$/, "");

const parseAllowedOrigins = (rawOrigins?: string): string[] => {
  const defaults = [
    "http://localhost:3000",
    "https://safecare-health.vercel.app",
  ];

  if (!rawOrigins) {
    return defaults;
  }

  const parsed = rawOrigins
    .split(",")
    .map(normalizeOrigin)
    .filter(Boolean);

  return Array.from(new Set([...defaults, ...parsed]));
};

const allowedOrigins = parseAllowedOrigins(process.env.CLIENT_URL);
const primaryClientUrl = normalizeOrigin(
  process.env.CLIENT_URL?.split(",")[0] || "http://localhost:3000"
);

const port = Number(process.env.PORT) || 5000;
const resolvedServerUrl = normalizeOrigin(
  process.env.SERVER_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    `http://localhost:${port}`
);

export const env = {
  port,
  nodeEnv: process.env.NODE_ENV || "development",
  serverUrl: resolvedServerUrl,
  clientUrl: primaryClientUrl,
  mongoUri: process.env.MONGODB_URI || "",
  jwtSecret: process.env.JWT_SECRET || "",
  googleClientId: process.env.GOOGLE_CLIENT_ID || "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
  imgbbApiKey: process.env.IMGBB_API_KEY || "",
  sslcommerzStoreId: process.env.SSLCOMMERZ_STORE_ID || "",
  sslcommerzStorePassword: process.env.SSLCOMMERZ_STORE_PASSWORD || "",
  stripeSecretKey: process.env.STRIPE_SECRET_KEY || "",
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || "",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  geminiModel: process.env.GEMINI_MODEL || "gemini-2.5-flash",
  smtpHost: process.env.SMTP_HOST || "",
  smtpPort: Number(process.env.SMTP_PORT) || 587,
  smtpUser: process.env.SMTP_USER || "",
  smtpPass: process.env.SMTP_PASS || "",
  smtpFrom: process.env.SMTP_FROM || process.env.SMTP_USER || "",
  cronSecret: process.env.CRON_SECRET || "",
  allowedOrigins,
};
