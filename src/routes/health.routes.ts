import { Router } from "express";
import { getApiHealth, getRootHealth } from "../controllers/health.controller";

const healthRouter = Router();

healthRouter.get("/", getRootHealth);
healthRouter.get("/api/health", getApiHealth);

export default healthRouter;
