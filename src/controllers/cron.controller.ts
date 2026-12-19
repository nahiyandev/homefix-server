import type { Request, Response } from "express";
import { env } from "../config/env";
import { Appointment } from "../models/appointment.model";
import {
  isEmailConfigured,
  sendAppointmentReminderEmail,
} from "../services/email.service";
import { normalizeConsultationMode } from "../utils/meeting";
import { sendError } from "../utils/http-error";

interface PopulatedUserEmail {
  name?: string;
  email?: string;
  clinic?: string;
  location?: string;
}

export const sendAppointmentReminders = async (
  req: Request,
  res: Response
): Promise<void> => {
  const configuredSecret = (process.env.CRON_SECRET || env.cronSecret || "").trim();

  if (configuredSecret) {
    const authHeader = req.headers.authorization || "";
    const bearer = authHeader.startsWith("Bearer ")
      ? authHeader.slice("Bearer ".length).trim()
      : "";
    const querySecret =
      typeof req.query.secret === "string" ? req.query.secret.trim() : "";

    if (bearer !== configuredSecret && querySecret !== configuredSecret) {
      sendError(res, 401, "Unauthorized cron invocation.");
      return;
    }
  }

  try {
    const now = new Date();
    const startOfTodayUtc = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
    );
    const next24hEnd = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    const candidates = await Appointment.find({
      status: "Confirmed",
      date: { $gte: startOfTodayUtc, $lte: next24hEnd },
      $or: [{ reminderSentAt: { $exists: false } }, { reminderSentAt: null }],
    })
      .select("_id")
      .lean();

    let processed = 0;
    let emailed = 0;
    let skipped = 0;
    const emailReady = isEmailConfigured();

    for (const candidate of candidates) {
      const claimed = await Appointment.findOneAndUpdate(
        {
          _id: candidate._id,
          $or: [
            { reminderSentAt: { $exists: false } },
            { reminderSentAt: null },
          ],
        },
        { $set: { reminderSentAt: new Date() } },
        { returnDocument: "after" }
      )
        .populate("patient", "name email")
        .populate("doctor", "name email clinic location");

      if (!claimed) continue;
      processed += 1;

      if (!emailReady) {
        skipped += 1;
        continue;
      }

      const patient = claimed.patient as unknown as PopulatedUserEmail | null;
      const doctor = claimed.doctor as unknown as PopulatedUserEmail | null;
      const dateStr = claimed.date.toISOString().slice(0, 10);
      const mode = normalizeConsultationMode(claimed.consultationMode);
      const clinicText =
        [doctor?.clinic, doctor?.location].filter(Boolean).join(", ") || "...";

      const tasks: Array<Promise<{ sent: boolean }>> = [];
      if (patient?.email) {
        tasks.push(
          sendAppointmentReminderEmail({
            to: patient.email,
            recipientName: patient.name || "Patient",
            otherPartyName: doctor?.name || "Your Specialist",
            date: dateStr,
            slotTime: claimed.slotTime,
            mode,
            meetingLink: claimed.meetingLink,
            clinic: clinicText,
          })
        );
      }
      if (doctor?.email) {
        tasks.push(
          sendAppointmentReminderEmail({
            to: doctor.email,
            recipientName: doctor.name || "Doctor",
            otherPartyName: patient?.name || "Patient",
            date: dateStr,
            slotTime: claimed.slotTime,
            mode,
            meetingLink: claimed.meetingLink,
            clinic: clinicText,
          })
        );
      }

      const results = await Promise.all(tasks);
      if (results.some((r) => r.sent)) {
        emailed += 1;
      } else {
        skipped += 1;
      }
    }

    res.status(200).json({
      status: "ok",
      processed,
      emailed,
      skipped,
      emailConfigured: emailReady,
    });
  } catch {
    sendError(res, 500, "Failed to process appointment reminders.");
  }
};
