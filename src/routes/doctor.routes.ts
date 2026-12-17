import { Router } from "express";
import {
  getDoctorById,
  getDoctors,
  getFeaturedDoctors,
} from "../controllers/doctor.controller";

const doctorRouter = Router();

doctorRouter.get("/", getDoctors);
doctorRouter.get("/featured", getFeaturedDoctors);
doctorRouter.get("/:id", getDoctorById);

export default doctorRouter;
