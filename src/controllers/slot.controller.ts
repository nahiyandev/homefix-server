import type { Request, Response } from "express";
import mongoose from "mongoose";
import { SLOT_MODES, Slot, type ISlot, type SlotMode } from "../models/slot.model";
import { releaseExpiredHolds } from "../services/hold-expiry.service";
import {
  emitSlotUpdate,
  subscribeSlotUpdates,
} from "../services/slot-events.service";
import type { AuthenticatedRequest } from "../types/auth-request";
import { normalizeConsultationMode } from "../utils/meeting";
import {
  formatMinutesTo12Hour,
  getTodayUtcMidnight,
  getUtcDayRange,
  normalizeDateToUtcMidnight,
  parseTimeToMinutes,
  timesOverlap,
} from "../utils/time";
import { validateAllowedBody } from "../utils/field-guard";
import { sendError } from "../utils/http-error";

const SLOT_ALLOWED_FIELDS = [
  "date",
  "startTime",
  "endTime",
  "fee",
  "mode",
] as const;

const SLOT_EXTRA_PROTECTED_FIELDS = ["Provider"] as const;

const formatSlot = (slot: ISlot) => ({
  id: String(slot._id),
  Provider: String(slot.Provider),
  date: slot.date,
  startTime: slot.startTime,
  endTime: slot.endTime,
  fee: slot.fee,
  mode: normalizeConsultationMode(slot.mode),
  isBooked: Boolean(slot.isBooked),
  createdAt: slot.createdAt,
});

interface ValidatedSlotInput {
  date: Date;
  startTime: string;
  endTime: string;
  startMinutes: number;
  endMinutes: number;
  fee: number;
  mode: SlotMode;
}

const validateSlotPayload = (
  body: Record<string, unknown>
): { valid: true; data: ValidatedSlotInput } | { valid: false; error: string } => {
  const date = normalizeDateToUtcMidnight(body.date);
  if (!date) {
    return { valid: false, error: "Please provide a valid date." };
  }

  const todayUtc = getTodayUtcMidnight();
  if (date.getTime() < todayUtc.getTime()) {
    return { valid: false, error: "Slot date must be today or in the future." };
  }

  const startRaw = typeof body.startTime === "string" ? body.startTime : "";
  const endRaw = typeof body.endTime === "string" ? body.endTime : "";
  const startMinutes = parseTimeToMinutes(startRaw);
  const endMinutes = parseTimeToMinutes(endRaw);

  if (startMinutes === null) {
    return { valid: false, error: "Please provide a valid start time." };
  }

  if (endMinutes === null) {
    return { valid: false, error: "Please provide a valid end time." };
  }

  if (endMinutes <= startMinutes) {
    return { valid: false, error: "End time must be after start time." };
  }

  const fee = Number(body.fee);
  if (!Number.isFinite(fee) || fee <= 0) {
    return { valid: false, error: "Consultation fee must be a positive number." };
  }

  const rawMode =
    typeof body.mode === "string" && body.mode.trim()
      ? body.mode.trim()
      : "Offline";
  if (!SLOT_MODES.includes(rawMode as SlotMode)) {
    return {
      valid: false,
      error: "Mode must be either 'Online' or 'Offline'.",
    };
  }
  const normalizedMode: SlotMode = normalizeConsultationMode(rawMode);

  return {
    valid: true,
    data: {
      date,
      startTime: formatMinutesTo12Hour(startMinutes),
      endTime: formatMinutesTo12Hour(endMinutes),
      startMinutes,
      endMinutes,
      fee,
      mode: normalizedMode,
    },
  };
};

const hasOverlappingSlot = async (
  ProviderId: mongoose.Types.ObjectId,
  date: Date,
  startMinutes: number,
  endMinutes: number,
  excludeSlotId?: mongoose.Types.ObjectId
): Promise<boolean> => {
  const { start, end } = getUtcDayRange(date);

  const query: Record<string, unknown> = {
    Provider: ProviderId,
    date: { $gte: start, $lt: end },
  };

  if (excludeSlotId) {
    query._id = { $ne: excludeSlotId };
  }

  const sameDaySlots = await Slot.find(query);

  for (const existing of sameDaySlots) {
    const existingStart = parseTimeToMinutes(existing.startTime);
    const existingEnd = parseTimeToMinutes(existing.endTime);

    if (
      existingStart !== null &&
      existingEnd !== null &&
      timesOverlap(startMinutes, endMinutes, existingStart, existingEnd)
    ) {
      return true;
    }
  }

  return false;
};

export const getMySlots = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  try {
    await releaseExpiredHolds({
      ProviderId: req.user._id as mongoose.Types.ObjectId,
    });

    const slots = await Slot.find({ Provider: req.user._id });

    slots.sort((a, b) => {
      const dateDiff = a.date.getTime() - b.date.getTime();
      if (dateDiff !== 0) return dateDiff;
      const aMin = parseTimeToMinutes(a.startTime) ?? 0;
      const bMin = parseTimeToMinutes(b.startTime) ?? 0;
      return aMin - bMin;
    });

    res.status(200).json({
      status: "ok",
      slots: slots.map(formatSlot),
    });
  } catch {
    sendError(res, 500, "Failed to load your slots.");
  }
};

export const createSlot = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const guard = validateAllowedBody(
    req.body,
    SLOT_ALLOWED_FIELDS,
    SLOT_EXTRA_PROTECTED_FIELDS
  );
  if (!guard.ok) {
    sendError(res, 403, guard.message);
    return;
  }

  const validation = validateSlotPayload(guard.data);

  if (!validation.valid) {
    sendError(res, 400, validation.error);
    return;
  }

  const { date, startTime, endTime, startMinutes, endMinutes, fee, mode } =
    validation.data;

  try {
    const overlaps = await hasOverlappingSlot(
      req.user._id as mongoose.Types.ObjectId,
      date,
      startMinutes,
      endMinutes
    );

    if (overlaps) {
      sendError(res, 400, "This slot overlaps with an existing slot on the same date. Please choose a different time range.");
      return;
    }

    const slot = await Slot.create({
      Provider: req.user._id,
      date,
      startTime,
      endTime,
      fee,
      mode,
      isBooked: false,
    });

    emitSlotUpdate({
      ProviderId: String(req.user._id),
      slotId: String(slot._id),
      action: "created",
      isBooked: false,
      date: slot.date.toISOString().slice(0, 10),
    });

    res.status(201).json({
      status: "ok",
      slot: formatSlot(slot),
    });
  } catch {
    sendError(res, 500, "Failed to create slot.");
  }
};

export const updateSlot = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Slot not found.");
    return;
  }

  try {
    const slot = await Slot.findById(id);

    if (!slot) {
      sendError(res, 404, "Slot not found.");
      return;
    }

    if (String(slot.Provider) !== String(req.user._id)) {
      sendError(res, 404, "Slot not found.");
      return;
    }

    if (slot.isBooked) {
      sendError(res, 400, "Booked slots cannot be edited.");
      return;
    }

    const guard = validateAllowedBody(
      req.body,
      SLOT_ALLOWED_FIELDS,
      SLOT_EXTRA_PROTECTED_FIELDS
    );
    if (!guard.ok) {
      sendError(res, 403, guard.message);
      return;
    }

    const body = guard.data;
    const mergedPayload: Record<string, unknown> = {
      date: body.date !== undefined ? body.date : slot.date,
      startTime: body.startTime !== undefined ? body.startTime : slot.startTime,
      endTime: body.endTime !== undefined ? body.endTime : slot.endTime,
      fee: body.fee !== undefined ? body.fee : slot.fee,
      mode: body.mode !== undefined ? body.mode : slot.mode,
    };

    const validation = validateSlotPayload(mergedPayload);
    if (!validation.valid) {
      sendError(res, 400, validation.error);
      return;
    }

    const { date, startTime, endTime, startMinutes, endMinutes, fee, mode } =
      validation.data;

    const overlaps = await hasOverlappingSlot(
      req.user._id as mongoose.Types.ObjectId,
      date,
      startMinutes,
      endMinutes,
      slot._id as mongoose.Types.ObjectId
    );

    if (overlaps) {
      sendError(res, 400, "This slot overlaps with an existing slot on the same date. Please choose a different time range.");
      return;
    }

    slot.date = date;
    slot.startTime = startTime;
    slot.endTime = endTime;
    slot.fee = fee;
    slot.mode = mode;

    await slot.save();

    emitSlotUpdate({
      ProviderId: String(req.user._id),
      slotId: String(slot._id),
      action: "updated",
      isBooked: Boolean(slot.isBooked),
      date: slot.date.toISOString().slice(0, 10),
    });

    res.status(200).json({
      status: "ok",
      slot: formatSlot(slot),
    });
  } catch {
    sendError(res, 500, "Failed to update slot.");
  }
};

export const deleteSlot = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Slot not found.");
    return;
  }

  try {
    const slot = await Slot.findById(id);

    if (!slot) {
      sendError(res, 404, "Slot not found.");
      return;
    }

    if (String(slot.Provider) !== String(req.user._id)) {
      sendError(res, 404, "Slot not found.");
      return;
    }

    if (slot.isBooked) {
      sendError(res, 400, "Booked slots cannot be deleted.");
      return;
    }

    const deletedDate = slot.date.toISOString().slice(0, 10);
    await slot.deleteOne();

    emitSlotUpdate({
      ProviderId: String(req.user._id),
      slotId: String(slot._id),
      action: "deleted",
      date: deletedDate,
    });

    res.status(200).json({
      status: "ok",
      message: "Slot deleted successfully.",
      id: String(slot._id),
    });
  } catch {
    sendError(res, 500, "Failed to delete slot.");
  }
};

export const streamProviderSlots = (req: Request, res: Response): void => {
  const ProviderId =
    typeof req.query.ProviderId === "string" ? req.query.ProviderId.trim() : "";

  if (!ProviderId || !mongoose.Types.ObjectId.isValid(ProviderId)) {
    sendError(res, 400, "Valid ProviderId query parameter is required.", "VALIDATION_ERROR");
    return;
  }

  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  res.write(
    `event: connected\ndata: ${JSON.stringify({ ProviderId, timestamp: new Date().toISOString() })}\n\n`
  );

  const unsubscribe = subscribeSlotUpdates(ProviderId, (payload) => {
    try {
      res.write(`event: slot_update\ndata: ${JSON.stringify(payload)}\n\n`);
    } catch {
      // Connection already closed
    }
  });

  const heartbeat = setInterval(() => {
    try {
      res.write(`: ping ${Date.now()}\n\n`);
    } catch {
      clearInterval(heartbeat);
      unsubscribe();
    }
  }, 25_000);

  req.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
};
