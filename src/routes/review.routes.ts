import { Router } from "express";
import { createReview, getPublicReviews } from "../controllers/review.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

const reviewRouter = Router();

reviewRouter.get("/public", getPublicReviews);
reviewRouter.post("/", authenticate, requireRole("patient"), createReview);

export default reviewRouter;
