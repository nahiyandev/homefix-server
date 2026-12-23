import type { Request, Response } from "express";
import mongoose from "mongoose";
import { User } from "../models/user.model";
import type { AuthenticatedRequest } from "../types/auth-request";
import { buildRoleScopedAccountContext } from "../services/ai-data-intent.service";
import {
  AiUnavailableError,
  generateHealthGuidance,
  type ChatHistoryItem,
} from "../services/gemini.service";
import { getProviderRatingStatsMap } from "../utils/ratings";
import { sendError } from "../utils/http-error";

const escapeRegex = (value: string): string => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};

export const postAiChat = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const message = typeof body.message === "string" ? body.message.trim() : "";

  if (!message) {
    sendError(res, 400, "Please describe your home service issue before sending a message.");
    return;
  }

  if (message.length > 1500) {
    sendError(res, 400, "Message is too long. Please keep it under 1,500 characters.");
    return;
  }

  const history: ChatHistoryItem[] = [];
  if (Array.isArray(body.history)) {
    for (const entry of body.history.slice(-8)) {
      if (typeof entry !== "object" || entry === null) continue;
      const record = entry as Record<string, unknown>;
      const role = record.role === "assistant" ? "assistant" : record.role === "user" ? "user" : null;
      const content =
        typeof record.content === "string" ? record.content.trim() : "";
      if (role && content) {
        history.push({ role, content });
      }
    }
  }

  try {
    const accountContext = req.user
      ? await buildRoleScopedAccountContext(req.user, message)
      : undefined;

    const reply = await generateHealthGuidance(
      message,
      history,
      accountContext
    );

    res.status(200).json({
      status: "ok",
      reply,
    });
  } catch (error) {
    if (error instanceof AiUnavailableError) {
      sendError(res, 502, error.message, "BAD_GATEWAY");
      return;
    }

    const errMsg =
      error instanceof Error
        ? error.message
        : "AI Service Assistant is temporarily unavailable. Please try again.";
    sendError(res, 502, errMsg, "BAD_GATEWAY");
  }
};

export const getAiSpecialists = async (
  req: Request,
  res: Response
): Promise<void> => {
  const specialty =
    typeof req.query.specialty === "string" ? req.query.specialty.trim() : "";

  try {
    const filter: Record<string, unknown> = {
      role: "operator",
      isVerified: true,
      isSuspended: { $ne: true },
    };

    if (specialty) {
      filter.category = new RegExp(`^${escapeRegex(specialty)}$`, "i");
    }

    const docs = await User.find(filter).sort({ name: 1 }).limit(6);

    const ratingMap = await getProviderRatingStatsMap(
      docs.map((d) => d._id as mongoose.Types.ObjectId)
    );

    const formatted = docs
      .map((doc) => doc.toPublicProvider(ratingMap.get(String(doc._id))))
      .sort((a, b) => (b.averageRating ?? -1) - (a.averageRating ?? -1));

    res.status(200).json({
      status: "ok",
      specialty: specialty || "All",
      Providers: formatted,
    });
  } catch {
    sendError(res, 500, "Failed to load recommended providers.");
  }
};
