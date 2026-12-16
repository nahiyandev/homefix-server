import type { Request, Response } from "express";
import { getDatabaseStatus } from "../config/db";

export const getRootHealth = (_req: Request, res: Response): void => {
  res.status(200).json({
    status: "ok",
    message: "SafeCare server is running",
  });
};

export const getApiHealth = (_req: Request, res: Response): void => {
  res.status(200).json({
    status: "ok",
    message: "SafeCare server is running",
    database: getDatabaseStatus(),
  });
};
