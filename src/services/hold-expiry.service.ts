import mongoose from "mongoose";
import {
  Appointment,
  PENDING_HOLD_DURATION_MS,
} from "../models/appointment.model";
import { Slot } from "../models/slot.model";

export interface ReleaseExpiredHoldsFilter {
  doctorId?: mongoose.Types.ObjectId | string;
  slotId?: mongoose.Types.ObjectId | string;
  now?: Date;
}

export interface ReleaseExpiredHoldsResult {
  releasedAppointments: number;
  releasedSlots: number;
}

/**
 * Finds Pending, non-Paid appointments whose 30-minute hold has expired,
 * marks them Cancelled (preserving history — never deleting), and frees
 * their reserved slots as long as no Paid/Confirmed/active Pending booking
 * holds the same slot.
 */
export const releaseExpiredHolds = async (
  filter: ReleaseExpiredHoldsFilter = {}
): Promise<ReleaseExpiredHoldsResult> => {
  const now = filter.now ?? new Date();
  const legacyCutoff = new Date(now.getTime() - PENDING_HOLD_DURATION_MS);

  const query: Record<string, unknown> = {
    status: "Pending",
    paymentStatus: { $ne: "Paid" },
    $or: [
      { holdExpiresAt: { $lte: now } },
      {
        $and: [
          {
            $or: [
              { holdExpiresAt: { $exists: false } },
              { holdExpiresAt: null },
            ],
          },
          { createdAt: { $lte: legacyCutoff } },
        ],
      },
    ],
  };

  if (filter.doctorId) {
    query.doctor = filter.doctorId;
  }

  if (filter.slotId) {
    query.slot = filter.slotId;
  }

  const expiredAppointments = await Appointment.find(query)
    .select("_id slot")
    .lean();

  if (expiredAppointments.length === 0) {
    return { releasedAppointments: 0, releasedSlots: 0 };
  }

  const appointmentIds = expiredAppointments.map((a) => a._id);

  // Guard status + paymentStatus again on write so a concurrent payment
  // completing in the same millisecond is never cancelled.
  const updateRes = await Appointment.updateMany(
    {
      _id: { $in: appointmentIds },
      status: "Pending",
      paymentStatus: { $ne: "Paid" },
    },
    {
      $set: { status: "Cancelled" },
    }
  );

  const candidateSlotIds = Array.from(
    new Set(
      expiredAppointments
        .map((a) => (a.slot ? String(a.slot) : ""))
        .filter(Boolean)
    )
  );

  let releasedSlots = 0;

  for (const slotId of candidateSlotIds) {
    const stillOccupied = await Appointment.exists({
      slot: slotId,
      $or: [
        { status: "Confirmed" },
        { paymentStatus: "Paid" },
        { status: "Pending" },
      ],
    });

    if (!stillOccupied) {
      const slotRes = await Slot.updateOne(
        { _id: slotId, isBooked: true },
        { $set: { isBooked: false } }
      );
      if (slotRes.modifiedCount > 0) {
        releasedSlots += 1;
      }
    }
  }

  return {
    releasedAppointments: updateRes.modifiedCount,
    releasedSlots,
  };
};
