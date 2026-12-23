import { Router } from "express";
import {
  getAdminAnalytics,
  getAdminBookings,
  getAdminTransactions,
  getAdminUsers,
  getPendingProviders,
  updateUserRole,
  updateUserSuspension,
  verifyProvider,
} from "../controllers/admin.controller";
import {
  exportAdminCsv,
  getAdminProviderPerformance,
} from "../controllers/admin-extra.controller";
import { getAdminContacts } from "../controllers/contact.controller";
import {
  createAdminCategory,
  deleteAdminCategory,
  getAdminCategories,
  updateAdminCategory,
} from "../controllers/category.controller";
import {
  deleteReview,
  getAdminReviews,
  moderateReview,
} from "../controllers/review.controller";
import {
  getAdminSettings,
  updateAdminSettings,
} from "../controllers/settings.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

const adminRouter = Router();

adminRouter.use(authenticate, requireRole("admin"));

adminRouter.get("/analytics", getAdminAnalytics);
adminRouter.get("/export", exportAdminCsv);
adminRouter.get("/Providers/pending", getPendingProviders);
adminRouter.get("/Providers/performance", getAdminProviderPerformance);
adminRouter.patch("/Providers/:id/verify", verifyProvider);
adminRouter.get("/users", getAdminUsers);
adminRouter.patch("/users/:id/role", updateUserRole);
adminRouter.patch("/users/:id/suspend", updateUserSuspension);
adminRouter.get("/transactions", getAdminTransactions);
adminRouter.get("/Bookings", getAdminBookings);
adminRouter.get("/reviews", getAdminReviews);
adminRouter.patch("/reviews/:id", moderateReview);
adminRouter.delete("/reviews/:id", deleteReview);
adminRouter.get("/contacts", getAdminContacts);
adminRouter.get("/categories", getAdminCategories);
adminRouter.post("/categories", createAdminCategory);
adminRouter.patch("/categories/:id", updateAdminCategory);
adminRouter.delete("/categories/:id", deleteAdminCategory);
adminRouter.get("/settings", getAdminSettings);
adminRouter.put("/settings", updateAdminSettings);

export default adminRouter;
