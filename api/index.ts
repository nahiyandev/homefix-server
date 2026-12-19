import type { IncomingMessage, ServerResponse } from "http";
import mongoose from "mongoose";
import app from "../src/app";
import { connectDatabase } from "../src/config/db";

let dbReady: Promise<void> | null = null;

const ensureDb = (): Promise<void> => {
  if (!dbReady || mongoose.connection.readyState !== 1) {
    dbReady = connectDatabase({ exitOnFailure: false }).catch((err) => {
      dbReady = null;
      throw err;
    });
  }
  return dbReady;
};

type VercelLikeResponse = ServerResponse & {
  status?: (code: number) => { json: (body: unknown) => void };
};

export default async function handler(
  req: IncomingMessage,
  res: VercelLikeResponse
): Promise<void> {
  try {
    await ensureDb();
  } catch {
    if (typeof res.status === "function") {
      res
        .status(500)
        .json({ success: false, message: "Database connection failed." });
    } else {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          success: false,
          message: "Database connection failed.",
        })
      );
    }
    return;
  }

  await new Promise<void>((resolve, reject) => {
    res.once("finish", resolve);
    res.once("close", resolve);
    res.once("error", reject);
    app(
      req as Parameters<typeof app>[0],
      res as Parameters<typeof app>[1]
    );
  });
}
