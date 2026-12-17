import { Router } from "express";
import { createContactMessage } from "../controllers/contact.controller";

const contactRouter = Router();

contactRouter.post("/", createContactMessage);

export default contactRouter;
