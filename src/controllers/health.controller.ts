import type { Request, Response } from "express";
import { checkDatabaseHealth } from "../config/db";

export const getRootHealth = (_req: Request, res: Response): void => {
  res.status(200).json({
    status: "ok",
    message: "SafeCare server is running",
  });
};

export const getApiHealth = async (
  _req: Request,
  res: Response
): Promise<void> => {
  const database = await checkDatabaseHealth();

  if (database === "connected") {
    res.status(200).json({
      status: "ok",
      message: "SafeCare server is running",
      database: "connected",
    });
    return;
  }

  res.status(503).json({
    status: "error",
    message: "SafeCare server is running",
    database: "disconnected",
  });
};
