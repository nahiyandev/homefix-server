import { Router } from "express";
import { downloadPaymentInvoice } from "../controllers/invoice.controller";
import {
  getMyPayments,
  handlePaymentCancel,
  handlePaymentFail,
  handlePaymentIpn,
  handlePaymentSuccess,
  initiatePayment,
} from "../controllers/payment.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

const paymentRouter = Router();

paymentRouter.get(
  "/mine",
  authenticate,
  requireRole("patient"),
  getMyPayments
);

paymentRouter.get(
  "/:appointmentId/invoice",
  authenticate,
  requireRole("patient"),
  downloadPaymentInvoice
);

paymentRouter.post(
  "/initiate",
  authenticate,
  requireRole("patient"),
  initiatePayment
);

// SSLCommerz gateway callbacks and IPN (no JWT auth; validated server-to-server via SSLCommerz Validation API)
paymentRouter.post("/success", handlePaymentSuccess);
paymentRouter.post("/fail", handlePaymentFail);
paymentRouter.post("/cancel", handlePaymentCancel);
paymentRouter.post("/ipn", handlePaymentIpn);

export default paymentRouter;
