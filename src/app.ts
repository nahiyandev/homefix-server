import cors from "cors";
import express from "express";
import { env } from "./config/env";
import authRouter from "./routes/auth.routes";
import doctorRouter from "./routes/doctor.routes";
import healthRouter from "./routes/health.routes";
import uploadRouter from "./routes/upload.routes";
import userRouter from "./routes/user.routes";

const app = express();

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || env.allowedOrigins.includes(origin)) {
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
app.use("/api/users", userRouter);
app.use("/api/upload", uploadRouter);

export default app;
