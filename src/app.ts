import cors from "cors";
import express from "express";
import { env } from "./config/env";
import adminRouter from "./routes/admin.routes";
import aiRouter from "./routes/ai.routes";
import analyticsRouter from "./routes/analytics.routes";
import appointmentRouter from "./routes/appointment.routes";
import authRouter from "./routes/auth.routes";
import contactRouter from "./routes/contact.routes";
import { getDepartments } from "./controllers/doctor.controller";
import doctorRouter from "./routes/doctor.routes";
import healthRouter from "./routes/health.routes";
import operatorRouter from "./routes/operator.routes";
import paymentRouter from "./routes/payment.routes";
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

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(healthRouter);
app.use("/api/auth", authRouter);
app.use("/api/doctors", doctorRouter);
app.get("/api/departments", getDepartments);
app.use("/api/reviews", reviewRouter);
app.use("/api/users", userRouter);
app.use("/api/upload", uploadRouter);
app.use("/api/appointments", appointmentRouter);
app.use("/api/payments", paymentRouter);
app.use("/api/slots", slotRouter);
app.use("/api/operator", operatorRouter);
app.use("/api/analytics", analyticsRouter);
app.use("/api/admin", adminRouter);
app.use("/api/contact", contactRouter);
app.use("/api/ai", aiRouter);
app.use("/api/wishlist", wishlistRouter);

export default app;
