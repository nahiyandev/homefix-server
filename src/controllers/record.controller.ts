import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import multer from "multer";
import { env } from "../config/env";
import { Appointment } from "../models/appointment.model";
import {
  MedicalRecord,
  RECORD_CATEGORIES,
  type IMedicalRecord,
  type RecordCategory,
} from "../models/record.model";
import type { AuthenticatedRequest } from "../types/auth-request";
import { sendError } from "../utils/http-error";

const MAX_RECORD_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_RECORD_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

const uploadRecordMulter = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RECORD_BYTES },
  fileFilter: (_req, file, callback) => {
    if (!ALLOWED_RECORD_MIMES.has(file.mimetype)) {
      callback(
        new Error("Only JPEG, PNG, WebP images or PDF files up to 5 MB are allowed.")
      );
      return;
    }
    callback(null, true);
  },
}).single("file");

export const handleRecordUploadMiddleware = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  uploadRecordMulter(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      sendError(res, 400, "Medical record file must be 5 MB or smaller.");
      return;
    }
    sendError(
      res,
      400,
      err instanceof Error ? err.message : "Invalid medical record file."
    );
  });
};

const formatRecord = (record: IMedicalRecord) => ({
  id: String(record._id),
  patient: String(record.patient),
  title: record.title,
  category: record.category,
  fileUrl: record.fileUrl,
  fileName: record.fileName,
  mimeType: record.mimeType,
  fileSize: record.fileSize,
  ...(record.notes ? { notes: record.notes } : {}),
  createdAt: record.createdAt,
});

interface ImgBBResponse {
  success?: boolean;
  data?: {
    url?: string;
    display_url?: string;
  };
}

export const createMedicalRecord = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  if (!req.file) {
    sendError(res, 400, "Please attach a report, prescription, or test result file.");
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawTitle = typeof body.title === "string" ? body.title.trim() : "";
  const title = rawTitle || req.file.originalname || "Medical Record";
  const rawCategory =
    typeof body.category === "string" ? body.category.trim() : "Report";
  const category: RecordCategory = RECORD_CATEGORIES.includes(
    rawCategory as RecordCategory
  )
    ? (rawCategory as RecordCategory)
    : "Report";
  const notes =
    typeof body.notes === "string" && body.notes.trim()
      ? body.notes.trim()
      : undefined;

  try {
    const base64Data = req.file.buffer.toString("base64");
    const isImage = req.file.mimetype.startsWith("image/");
    const apiKey = env.imgbbApiKey || process.env.IMGBB_API_KEY || "";

    let fileUrl = `data:${req.file.mimetype};base64,${base64Data}`;

    if (isImage && apiKey) {
      try {
        const params = new URLSearchParams();
        params.append("image", base64Data);
        const imgbbRes = await fetch(
          `https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`,
          { method: "POST", body: params }
        );
        const payload = (await imgbbRes.json()) as ImgBBResponse;
        const hosted = payload.data?.display_url || payload.data?.url;
        if (imgbbRes.ok && payload.success && hosted) {
          fileUrl = hosted;
        }
      } catch {
        // Fall back to safe data URL
      }
    }

    const record = await MedicalRecord.create({
      patient: req.user._id,
      title,
      category,
      fileUrl,
      fileName: req.file.originalname || "document",
      mimeType: req.file.mimetype,
      fileSize: req.file.size,
      ...(notes ? { notes } : {}),
    });

    res.status(201).json({
      status: "ok",
      record: formatRecord(record),
    });
  } catch {
    sendError(res, 500, "Failed to upload medical record.");
  }
};

export const getMyMedicalRecords = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  try {
    const records = await MedicalRecord.find({ patient: req.user._id }).sort({
      createdAt: -1,
    });

    res.status(200).json({
      status: "ok",
      records: records.map(formatRecord),
    });
  } catch {
    sendError(res, 500, "Failed to load your medical records.");
  }
};

export const getPatientMedicalRecords = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const patientId =
    typeof req.params.patientId === "string" ? req.params.patientId.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(patientId)) {
    sendError(res, 404, "Patient not found.");
    return;
  }

  try {
    const isAdmin = req.user.role === "admin";
    const isOwnPatient =
      req.user.role === "patient" && String(req.user._id) === patientId;

    let isAssignedDoctor = false;
    if (req.user.role === "operator") {
      const hasRelation = await Appointment.exists({
        doctor: req.user._id,
        patient: new mongoose.Types.ObjectId(patientId),
      });
      isAssignedDoctor = Boolean(hasRelation);
    }

    if (!isAdmin && !isOwnPatient && !isAssignedDoctor) {
      sendError(
        res,
        403,
        "Forbidden. You do not have permission to view this patient's medical records."
      );
      return;
    }

    const records = await MedicalRecord.find({
      patient: new mongoose.Types.ObjectId(patientId),
    }).sort({ createdAt: -1 });

    res.status(200).json({
      status: "ok",
      records: records.map(formatRecord),
    });
  } catch {
    sendError(res, 500, "Failed to load patient medical records.");
  }
};

export const deleteMyMedicalRecord = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Medical record not found.");
    return;
  }

  try {
    const record = await MedicalRecord.findById(id);
    if (!record) {
      sendError(res, 404, "Medical record not found.");
      return;
    }

    if (
      String(record.patient) !== String(req.user._id) &&
      req.user.role !== "admin"
    ) {
      sendError(res, 403, "Forbidden. You can only delete your own records.");
      return;
    }

    await record.deleteOne();

    res.status(200).json({
      status: "ok",
      id: String(record._id),
      message: "Medical record deleted.",
    });
  } catch {
    sendError(res, 500, "Failed to delete medical record.");
  }
};
