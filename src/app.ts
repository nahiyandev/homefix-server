import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { env } from "./config/env";
import { sendError } from "./utils/http-error";
import adminRouter from "./routes/admin.routes";
import aiRouter from "./routes/ai.routes";
import analyticsRouter from "./routes/analytics.routes";
import BookingRouter from "./routes/booking.routes";
import authRouter from "./routes/auth.routes";
import contactRouter from "./routes/contact.routes";
import { sendBookingReminders } from "./controllers/cron.controller";
import { getPublicCategories } from "./controllers/category.controller";
import { handleStripeWebhook } from "./controllers/payment.controller";
import { getPublicSettings } from "./controllers/settings.controller";
import ProviderRouter from "./routes/provider.routes";
import healthRouter from "./routes/health.routes";
import notificationRouter from "./routes/notification.routes";
import operatorRouter from "./routes/operator.routes";
import packageRouter from "./routes/package.routes";
import paymentRouter from "./routes/payment.routes";
import recordRouter from "./routes/record.routes";
import reviewRouter from "./routes/review.routes";
import slotRouter from "./routes/slot.routes";
import uploadRouter from "./routes/upload.routes";
import userRouter from "./routes/user.routes";
import wishlistRouter from "./routes/wishlist.routes";

const app = express();

app.set("trust proxy", 1);

app.use(
  cors({
    origin: (origin, callback) => {
      const normalized = origin ? origin.replace(/\/+$/, "") : "";
      if (!normalized || env.allowedOrigins.includes(normalized)) {
        callback(null, true);
        return;
      }

      callback(new Error(`Origin ${origin} is not allowed by CORS`));
    },
    credentials: true,
  })
);

// Stripe webhook must receive the raw request body before express.json() parses it
app.post(
  "/api/payments/stripe-webhook",
  express.raw({ type: "application/json" }),
  handleStripeWebhook
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(healthRouter);
app.use("/api/auth", authRouter);
app.use("/api/Providers", ProviderRouter);
app.get("/api/categories", getPublicCategories);
app.get("/api/settings/public", getPublicSettings);
app.use("/api/reviews", reviewRouter);
app.use("/api/users", userRouter);
app.use("/api/upload", uploadRouter);
app.use("/api/Bookings", BookingRouter);
app.use("/api/payments", paymentRouter);
app.use("/api/slots", slotRouter);
app.use("/api/packages", packageRouter);
app.use("/api/operator", operatorRouter);
app.use("/api/analytics", analyticsRouter);
app.use("/api/admin", adminRouter);
app.use("/api/contact", contactRouter);
app.use("/api/ai", aiRouter);
app.use("/api/wishlist", wishlistRouter);
app.use("/api/notifications", notificationRouter);
app.use("/api/records", recordRouter);
app.get("/api/cron/reminders", sendBookingReminders);

// JSON 404 handler for any unmatched route
app.use((_req: Request, res: Response) => {
  sendError(res, 404, "Route not found.", "NOT_FOUND");
});

// Global error-handling middleware (JSON error envelope, no stack traces leaked)
app.use(
  (err: unknown, _req: Request, res: Response, next: NextFunction): void => {
    if (res.headersSent) {
      next(err);
      return;
    }

    if (
      err instanceof SyntaxError &&
      "status" in err &&
      (err as { status?: number }).status === 400 &&
      "body" in err
    ) {
      sendError(res, 400, "Invalid JSON payload.", "VALIDATION_ERROR");
      return;
    }

    if (
      err instanceof Error &&
      err.message.toLowerCase().includes("not allowed by cors")
    ) {
      sendError(res, 403, err.message, "FORBIDDEN");
      return;
    }

    if (env.nodeEnv !== "production" && err instanceof Error) {
      console.error("[HomeFix Error]", err.message);
    }

    sendError(res, 500, "Internal server error.", "INTERNAL_ERROR");
  }
);

export default app;
