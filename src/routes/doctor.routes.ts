import { Router } from "express";
import { getPublicDepartments } from "../controllers/department.controller";
import {
  getDoctorAvailabilityCalendar,
  getDoctorById,
  getDoctorPublicSlots,
  getDoctors,
  getFeaturedDoctors,
} from "../controllers/doctor.controller";
import { getDoctorReviews } from "../controllers/review.controller";

const doctorRouter = Router();

doctorRouter.get("/", getDoctors);
doctorRouter.get("/featured", getFeaturedDoctors);
doctorRouter.get("/departments", getPublicDepartments);
doctorRouter.get("/:id/availability", getDoctorAvailabilityCalendar);
doctorRouter.get("/:id/slots", getDoctorPublicSlots);
doctorRouter.get("/:id/reviews", getDoctorReviews);
doctorRouter.get("/:id", getDoctorById);

export default doctorRouter;
