import { Router } from "express";
import {
  addToWishlist,
  getMyWishlist,
  removeFromWishlist,
} from "../controllers/wishlist.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

const wishlistRouter = Router();

wishlistRouter.use(authenticate, requireRole("patient"));

wishlistRouter.get("/", getMyWishlist);
wishlistRouter.post("/:doctorId", addToWishlist);
wishlistRouter.delete("/:doctorId", removeFromWishlist);

export default wishlistRouter;
