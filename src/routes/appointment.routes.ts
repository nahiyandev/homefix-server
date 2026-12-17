import { Router } from "express";
import {
  cancelMyAppointment,
  createAppointmentPrescription,
  getDoctorAppointments,
  getMyAppointments,
  updateAppointmentStatus,
} from "../controllers/appointment.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

const appointmentRouter = Router();

appointmentRouter.get(
  "/mine",
  authenticate,
  requireRole("patient"),
  getMyAppointments
);

appointmentRouter.get(
  "/doctor",
  authenticate,
  requireRole("operator"),
  getDoctorAppointments
);

appointmentRouter.patch(
  "/:id/cancel",
  authenticate,
  requireRole("patient"),
  cancelMyAppointment
);

appointmentRouter.patch(
  "/:id/status",
  authenticate,
  requireRole("operator"),
  updateAppointmentStatus
);

appointmentRouter.post(
  "/:id/prescription",
  authenticate,
  requireRole("operator"),
  createAppointmentPrescription
);

export default appointmentRouter;
