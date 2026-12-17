import { Router } from "express";
import {
  getMe,
  googleAuth,
  login,
  register,
} from "../controllers/auth.controller";
import { authenticate } from "../middleware/auth.middleware";

const authRouter = Router();

authRouter.post("/register", register);
authRouter.post("/login", login);
authRouter.post("/google", googleAuth);
authRouter.get("/me", authenticate, getMe);

export default authRouter;
