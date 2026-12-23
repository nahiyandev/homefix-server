import { Router } from "express";
import {
  createPackage,
  deletePackage,
  getMyPackages,
  updatePackage,
} from "../controllers/package.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

const packageRouter = Router();

packageRouter.use(authenticate, requireRole("operator"));

packageRouter.get("/mine", getMyPackages);
packageRouter.post("/", createPackage);
packageRouter.patch("/:id", updatePackage);
packageRouter.delete("/:id", deletePackage);

export default packageRouter;
