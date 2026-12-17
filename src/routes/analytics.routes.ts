import { Router } from "express";
import { getPublicAnalytics } from "../controllers/analytics.controller";
import { getOperatorAnalytics } from "../controllers/operator.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

const analyticsRouter = Router();

analyticsRouter.get("/public", getPublicAnalytics);

analyticsRouter.get(
  "/operator",
  authenticate,
  requireRole("operator"),
  getOperatorAnalytics
);

export default analyticsRouter;
