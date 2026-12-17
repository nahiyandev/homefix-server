import { Router } from "express";
import { getOperatorAnalytics } from "../controllers/operator.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

const operatorRouter = Router();

operatorRouter.get(
  "/analytics",
  authenticate,
  requireRole("operator"),
  getOperatorAnalytics
);

operatorRouter.get(
  "/operator",
  authenticate,
  requireRole("operator"),
  getOperatorAnalytics
);

export default operatorRouter;
