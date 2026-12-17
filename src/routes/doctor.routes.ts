import { Router } from "express";
import {
  getDoctorById,
  getDoctorPublicSlots,
  getDoctors,
  getFeaturedDoctors,
} from "../controllers/doctor.controller";

const doctorRouter = Router();

doctorRouter.get("/", getDoctors);
doctorRouter.get("/featured", getFeaturedDoctors);
doctorRouter.get("/:id/slots", getDoctorPublicSlots);
doctorRouter.get("/:id", getDoctorById);

export default doctorRouter;
