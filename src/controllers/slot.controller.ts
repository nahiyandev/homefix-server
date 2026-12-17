import type { Request, Response } from "express";
import mongoose from "mongoose";
import { SLOT_MODES, Slot, type ISlot, type SlotMode } from "../models/slot.model";
import {
  formatMinutesTo12Hour,
  getTodayUtcMidnight,
  getUtcDayRange,
  normalizeDateToUtcMidnight,
  parseTimeToMinutes,
  timesOverlap,
} from "../utils/time";

const formatSlot = (slot: ISlot) => ({
  id: String(slot._id),
  doctor: String(slot.doctor),
  date: slot.date,
  startTime: slot.startTime,
  endTime: slot.endTime,
  fee: slot.fee,
  mode: slot.mode,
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
      : "In-Person";
  if (!SLOT_MODES.includes(rawMode as SlotMode)) {
    return {
      valid: false,
      error: "Mode must be either 'In-Person' or 'Online'.",
    };
  }

  return {
    valid: true,
    data: {
      date,
      startTime: formatMinutesTo12Hour(startMinutes),
      endTime: formatMinutesTo12Hour(endMinutes),
      startMinutes,
      endMinutes,
      fee,
      mode: rawMode as SlotMode,
    },
  };
};

const hasOverlappingSlot = async (
  doctorId: mongoose.Types.ObjectId,
  date: Date,
  startMinutes: number,
  endMinutes: number,
  excludeSlotId?: mongoose.Types.ObjectId
): Promise<boolean> => {
  const { start, end } = getUtcDayRange(date);

  const query: Record<string, unknown> = {
    doctor: doctorId,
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
  req: Request,
  res: Response
): Promise<void> => {
  if (!req.user) {
    res.status(401).json({
      status: "error",
      message: "Authentication required.",
    });
    return;
  }

  try {
    const slots = await Slot.find({ doctor: req.user._id }).sort({ date: 1 });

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
    res.status(500).json({
      status: "error",
      message: "Failed to load your slots.",
    });
  }
};

export const createSlot = async (
  req: Request,
  res: Response
): Promise<void> => {
  if (!req.user) {
    res.status(401).json({
      status: "error",
      message: "Authentication required.",
    });
    return;
  }

  const validation = validateSlotPayload(
    (req.body ?? {}) as Record<string, unknown>
  );

  if (!validation.valid) {
    res.status(400).json({
      status: "error",
      message: validation.error,
    });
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
      res.status(400).json({
        status: "error",
        message:
          "This slot overlaps with an existing slot on the same date. Please choose a different time range.",
      });
      return;
    }

    const slot = await Slot.create({
      doctor: req.user._id,
      date,
      startTime,
      endTime,
      fee,
      mode,
      isBooked: false,
    });

    res.status(201).json({
      status: "ok",
      slot: formatSlot(slot),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to create slot.",
    });
  }
};

export const updateSlot = async (
  req: Request,
  res: Response
): Promise<void> => {
  if (!req.user) {
    res.status(401).json({
      status: "error",
      message: "Authentication required.",
    });
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    res.status(404).json({
      status: "error",
      message: "Slot not found.",
    });
    return;
  }

  try {
    const slot = await Slot.findById(id);

    if (!slot) {
      res.status(404).json({
        status: "error",
        message: "Slot not found.",
      });
      return;
    }

    if (String(slot.doctor) !== String(req.user._id)) {
      res.status(403).json({
        status: "error",
        message: "Forbidden. You can only edit your own slots.",
      });
      return;
    }

    if (slot.isBooked) {
      res.status(400).json({
        status: "error",
        message: "Booked slots cannot be edited.",
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const mergedPayload: Record<string, unknown> = {
      date: body.date !== undefined ? body.date : slot.date,
      startTime: body.startTime !== undefined ? body.startTime : slot.startTime,
      endTime: body.endTime !== undefined ? body.endTime : slot.endTime,
      fee: body.fee !== undefined ? body.fee : slot.fee,
      mode: body.mode !== undefined ? body.mode : slot.mode,
    };

    const validation = validateSlotPayload(mergedPayload);
    if (!validation.valid) {
      res.status(400).json({
        status: "error",
        message: validation.error,
      });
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
      res.status(400).json({
        status: "error",
        message:
          "This slot overlaps with an existing slot on the same date. Please choose a different time range.",
      });
      return;
    }

    slot.date = date;
    slot.startTime = startTime;
    slot.endTime = endTime;
    slot.fee = fee;
    slot.mode = mode;

    await slot.save();

    res.status(200).json({
      status: "ok",
      slot: formatSlot(slot),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to update slot.",
    });
  }
};

export const deleteSlot = async (
  req: Request,
  res: Response
): Promise<void> => {
  if (!req.user) {
    res.status(401).json({
      status: "error",
      message: "Authentication required.",
    });
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    res.status(404).json({
      status: "error",
      message: "Slot not found.",
    });
    return;
  }

  try {
    const slot = await Slot.findById(id);

    if (!slot) {
      res.status(404).json({
        status: "error",
        message: "Slot not found.",
      });
      return;
    }

    if (String(slot.doctor) !== String(req.user._id)) {
      res.status(403).json({
        status: "error",
        message: "Forbidden. You can only delete your own slots.",
      });
      return;
    }

    if (slot.isBooked) {
      res.status(400).json({
        status: "error",
        message: "Booked slots cannot be deleted.",
      });
      return;
    }

    await slot.deleteOne();

    res.status(200).json({
      status: "ok",
      message: "Slot deleted successfully.",
      id: String(slot._id),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to delete slot.",
    });
  }
};
