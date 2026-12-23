import { Router } from "express";
import {
  createSlot,
  deleteSlot,
  getMySlots,
  streamProviderSlots,
  updateSlot,
} from "../controllers/slot.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

const slotRouter = Router();

slotRouter.get("/stream", streamProviderSlots);
slotRouter.get("/", authenticate, requireRole("operator"), getMySlots);
slotRouter.get("/mine", authenticate, requireRole("operator"), getMySlots);
slotRouter.post("/", authenticate, requireRole("operator"), createSlot);
slotRouter.patch("/:id", authenticate, requireRole("operator"), updateSlot);
slotRouter.delete("/:id", authenticate, requireRole("operator"), deleteSlot);

export default slotRouter;
