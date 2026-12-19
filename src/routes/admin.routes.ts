import { Router } from "express";
import {
  getAdminAnalytics,
  getAdminAppointments,
  getAdminTransactions,
  getAdminUsers,
  getPendingDoctors,
  updateUserRole,
  updateUserSuspension,
  verifyDoctor,
} from "../controllers/admin.controller";
import { getAdminContacts } from "../controllers/contact.controller";
import {
  createAdminDepartment,
  deleteAdminDepartment,
  getAdminDepartments,
  updateAdminDepartment,
} from "../controllers/department.controller";
import {
  getAdminSettings,
  updateAdminSettings,
} from "../controllers/settings.controller";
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
adminRouter.get("/appointments", getAdminAppointments);
adminRouter.get("/contacts", getAdminContacts);
adminRouter.get("/departments", getAdminDepartments);
adminRouter.post("/departments", createAdminDepartment);
adminRouter.patch("/departments/:id", updateAdminDepartment);
adminRouter.delete("/departments/:id", deleteAdminDepartment);
adminRouter.get("/settings", getAdminSettings);
adminRouter.put("/settings", updateAdminSettings);

export default adminRouter;
