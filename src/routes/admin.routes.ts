import { Router } from "express";
import {
  getAdminAnalytics,
  getAdminTransactions,
  getAdminUsers,
  getPendingDoctors,
  updateUserRole,
  updateUserSuspension,
  verifyDoctor,
} from "../controllers/admin.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

const adminRouter = Router();

adminRouter.use(authenticate, requireRole("admin"));

adminRouter.get("/analytics", getAdminAnalytics);
adminRouter.get("/doctors/pending", getPendingDoctors);
adminRouter.patch("/doctors/:id/verify", verifyDoctor);
adminRouter.get("/users", getAdminUsers);
adminRouter.patch("/users/:id/role", updateUserRole);
adminRouter.patch("/users/:id/suspend", updateUserSuspension);
adminRouter.get("/transactions", getAdminTransactions);

export default adminRouter;
