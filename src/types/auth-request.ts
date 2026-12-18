import type { Request } from "express";
import type { IUser } from "../models/user.model";

export interface AuthenticatedRequest extends Request {
  user?: IUser;
}
