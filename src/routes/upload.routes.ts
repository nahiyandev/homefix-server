import { Router } from "express";
import {
  handleAvatarUploadMiddleware,
  uploadAvatar,
} from "../controllers/upload.controller";
import { authenticate } from "../middleware/auth.middleware";

const uploadRouter = Router();

uploadRouter.post(
  "/avatar",
  authenticate,
  handleAvatarUploadMiddleware,
  uploadAvatar
);

export default uploadRouter;
