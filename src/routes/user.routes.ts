import { Router } from "express";
import { updateProfile } from "../controllers/user.controller";
import { authenticate } from "../middleware/auth.middleware";

const userRouter = Router();

userRouter.put("/profile", authenticate, updateProfile);

export default userRouter;
