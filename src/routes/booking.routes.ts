import { Router } from "express";
import {
  cancelMyBooking,
  createBooking,
  createBookingPrescription,
  getBookingById,
  getProviderBookings,
  getMyBookings,
  updateBookingAttendance,
  updateBookingStatus,
} from "../controllers/Booking.controller";
import { downloadConsultationNotesPdf } from "../controllers/notes.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

const BookingRouter = Router();

BookingRouter.post(
  "/",
  authenticate,
  requireRole("Customer"),
  createBooking
);

BookingRouter.get(
  "/mine",
  authenticate,
  requireRole("Customer"),
  getMyBookings
);

BookingRouter.get(
  "/Provider",
  authenticate,
  requireRole("operator"),
  getProviderBookings
);

BookingRouter.get("/:id", authenticate, getBookingById);

BookingRouter.patch(
  "/:id/cancel",
  authenticate,
  requireRole("Customer"),
  cancelMyBooking
);

BookingRouter.patch(
  "/:id/status",
  authenticate,
  requireRole("operator", "admin"),
  updateBookingStatus
);

BookingRouter.patch(
  "/:id/attendance",
  authenticate,
  requireRole("operator"),
  updateBookingAttendance
);

BookingRouter.get(
  "/:id/notes-pdf",
  authenticate,
  downloadConsultationNotesPdf
);

BookingRouter.post(
  "/:id/prescription",
  authenticate,
  requireRole("operator"),
  createBookingPrescription
);

export default BookingRouter;
