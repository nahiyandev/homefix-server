import { Router } from "express";
import { getProfile, updateProfile } from "../controllers/user.controller";
import { authenticate } from "../middleware/auth.middleware";

const userRouter = Router();

userRouter.get("/profile", authenticate, getProfile);
userRouter.put("/profile", authenticate, updateProfile);

export default userRouter;
