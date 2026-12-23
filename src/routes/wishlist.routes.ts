import { Router } from "express";
import {
  addToWishlist,
  getMyWishlist,
  removeFromWishlist,
} from "../controllers/wishlist.controller";
import { authenticate, requireRole } from "../middleware/auth.middleware";

const wishlistRouter = Router();

wishlistRouter.use(authenticate, requireRole("Customer"));

wishlistRouter.get("/", getMyWishlist);
wishlistRouter.post("/:ProviderId", addToWishlist);
wishlistRouter.delete("/:ProviderId", removeFromWishlist);

export default wishlistRouter;
