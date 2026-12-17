import { Router } from "express";
import { getMyPayments } from "../controllers/payment.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

const paymentRouter = Router();

paymentRouter.get(
  "/mine",
  authenticate,
  requireRole("patient"),
  getMyPayments
);

export default paymentRouter;
