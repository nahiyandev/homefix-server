import { Router } from "express";
import { downloadPaymentInvoice } from "../controllers/invoice.controller";
import {
  finalizeStripePayment,
  getMyPayments,
  handlePaymentCancel,
  handlePaymentFail,
  handlePaymentIpn,
  handlePaymentSuccess,
  initiateMfsPayment,
  initiatePayment,
  verifyMfsPayment,
} from "../controllers/payment.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

const paymentRouter = Router();

paymentRouter.get(
  "/mine",
  authenticate,
  requireRole("Customer"),
  getMyPayments
);

paymentRouter.get(
  "/:BookingId/invoice",
  authenticate,
  requireRole("Customer"),
  downloadPaymentInvoice
);

paymentRouter.post(
  "/:BookingId/finalize",
  authenticate,
  requireRole("Customer"),
  finalizeStripePayment
);

paymentRouter.post(
  "/initiate",
  authenticate,
  requireRole("Customer"),
  initiatePayment
);

paymentRouter.post(
  "/mfs/initiate",
  authenticate,
  requireRole("Customer"),
  initiateMfsPayment
);

paymentRouter.post(
  "/mfs/:transactionId/verify",
  authenticate,
  requireRole("admin", "operator"),
  verifyMfsPayment
);

// SSLCommerz gateway callbacks and IPN (no JWT auth; validated server-to-server via SSLCommerz Validation API)
paymentRouter.post("/success", handlePaymentSuccess);
paymentRouter.post("/fail", handlePaymentFail);
paymentRouter.post("/cancel", handlePaymentCancel);
paymentRouter.post("/ipn", handlePaymentIpn);

export default paymentRouter;
