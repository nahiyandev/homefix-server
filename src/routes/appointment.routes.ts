import { Router } from "express";
import {
  cancelMyAppointment,
  getMyAppointments,
} from "../controllers/appointment.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

const appointmentRouter = Router();

appointmentRouter.get(
  "/mine",
  authenticate,
  requireRole("patient"),
  getMyAppointments
);

appointmentRouter.patch(
  "/:id/cancel",
  authenticate,
  requireRole("patient"),
  cancelMyAppointment
);

export default appointmentRouter;
