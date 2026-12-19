import { Router } from "express";
import {
  handleAvatarUploadMiddleware,
  handleLicenseUploadMiddleware,
  uploadAvatar,
  uploadLicenseDocument,
} from "../controllers/upload.controller";
import { authenticate } from "../middleware/auth.middleware";

const uploadRouter = Router();

uploadRouter.post(
  "/avatar",
  authenticate,
  handleAvatarUploadMiddleware,
  uploadAvatar
);

uploadRouter.post(
  "/license",
  handleLicenseUploadMiddleware,
  uploadLicenseDocument
);

export default uploadRouter;
