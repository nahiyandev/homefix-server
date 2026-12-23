import { Router } from "express";
import { getPublicCategories } from "../controllers/category.controller";
import { getProviderPackages } from "../controllers/package.controller";
import {
  getProviderAvailabilityCalendar,
  getProviderById,
  getProviderPublicSlots,
  getProviders,
  getFeaturedProviders,
} from "../controllers/provider.controller";
import { getProviderReviews } from "../controllers/review.controller";

const ProviderRouter = Router();

ProviderRouter.get("/", getProviders);
ProviderRouter.get("/featured", getFeaturedProviders);
ProviderRouter.get("/categories", getPublicCategories);
ProviderRouter.get("/:id/availability", getProviderAvailabilityCalendar);
ProviderRouter.get("/:id/slots", getProviderPublicSlots);
ProviderRouter.get("/:id/packages", getProviderPackages);
ProviderRouter.get("/:id/reviews", getProviderReviews);
ProviderRouter.get("/:id", getProviderById);

export default ProviderRouter;
