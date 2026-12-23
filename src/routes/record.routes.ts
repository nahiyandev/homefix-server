import { Router } from "express";
import {
  createMedicalRecord,
  deleteMyMedicalRecord,
  getMyMedicalRecords,
  getCustomerMedicalRecords,
  handleRecordUploadMiddleware,
} from "../controllers/record.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

const recordRouter = Router();

recordRouter.post(
  "/",
  authenticate,
  requireRole("Customer"),
  handleRecordUploadMiddleware,
  createMedicalRecord
);

recordRouter.get(
  "/mine",
  authenticate,
  requireRole("Customer"),
  getMyMedicalRecords
);

recordRouter.get(
  "/Customer/:CustomerId",
  authenticate,
  getCustomerMedicalRecords
);

recordRouter.delete("/:id", authenticate, deleteMyMedicalRecord);

export default recordRouter;
