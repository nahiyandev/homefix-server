import { Router } from "express";
import { getAiSpecialists, postAiChat } from "../controllers/ai.controller";
import { authenticate } from "../middleware/auth.middleware";
import { createUserRateLimiter } from "../middleware/rateLimit.middleware";

const aiRouter = Router();

const aiChatRateLimiter = createUserRateLimiter({
  maxRequests: 20,
  windowMs: 60 * 60 * 1000, // 20 messages per hour per user
  message:
    "You have reached the hourly limit (20 messages/hour) for the AI Service Assistant. Please wait a little and try again.",
});

aiRouter.post("/chat", authenticate, aiChatRateLimiter, postAiChat);
aiRouter.get("/specialists", authenticate, getAiSpecialists);

export default aiRouter;
