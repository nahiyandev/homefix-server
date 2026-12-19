import { Router } from "express";
import {
  createMedicalRecord,
  deleteMyMedicalRecord,
  getMyMedicalRecords,
  getPatientMedicalRecords,
  handleRecordUploadMiddleware,
} from "../controllers/record.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

const recordRouter = Router();

recordRouter.post(
  "/",
  authenticate,
  requireRole("patient"),
  handleRecordUploadMiddleware,
  createMedicalRecord
);

recordRouter.get(
  "/mine",
  authenticate,
  requireRole("patient"),
  getMyMedicalRecords
);

recordRouter.get(
  "/patient/:patientId",
  authenticate,
  getPatientMedicalRecords
);

recordRouter.delete("/:id", authenticate, deleteMyMedicalRecord);

export default recordRouter;
