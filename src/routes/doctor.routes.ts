import { Router } from "express";
import { getPublicDepartments } from "../controllers/department.controller";
import {
  getProviderAvailabilityCalendar,
  getProviderById,
  getProviderPublicSlots,
  getProviders,
  getFeaturedProviders,
} from "../controllers/Provider.controller";
import { getProviderReviews } from "../controllers/review.controller";

const ProviderRouter = Router();

ProviderRouter.get("/", getProviders);
ProviderRouter.get("/featured", getFeaturedProviders);
ProviderRouter.get("/departments", getPublicDepartments);
ProviderRouter.get("/:id/availability", getProviderAvailabilityCalendar);
ProviderRouter.get("/:id/slots", getProviderPublicSlots);
ProviderRouter.get("/:id/reviews", getProviderReviews);
ProviderRouter.get("/:id", getProviderById);

export default ProviderRouter;
