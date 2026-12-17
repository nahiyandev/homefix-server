import { Router } from "express";
import {
  cancelMyAppointment,
  createAppointment,
  createAppointmentPrescription,
  getAppointmentById,
  getDoctorAppointments,
  getMyAppointments,
  updateAppointmentStatus,
} from "../controllers/appointment.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

const appointmentRouter = Router();

appointmentRouter.post(
  "/",
  authenticate,
  requireRole("patient"),
  createAppointment
);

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

appointmentRouter.get("/:id", authenticate, getAppointmentById);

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
