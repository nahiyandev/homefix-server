import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { env } from "../config/env";
import { sendError } from "../utils/http-error";

const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_AVATAR_BYTES,
  },
  fileFilter: (_req, file, callback) => {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      callback(
        new Error("Only image files (JPEG, PNG, WebP, GIF) are allowed.")
      );
      return;
    }
    callback(null, true);
  },
}).single("avatar");

export const handleAvatarUploadMiddleware = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  upload(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }

    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        sendError(res, 400, "Avatar image must be 2 MB or smaller.");
        return;
      }

      sendError(res, 400, err.message || "Invalid file upload.");
      return;
    }

    const message =
      err instanceof Error ? err.message : "Invalid image file.";
    sendError(res, 400, message);
  });
};

interface ImgBBResponse {
  success?: boolean;
  data?: {
    url?: string;
    display_url?: string;
  };
  error?: {
    message?: string;
  };
}

export const uploadAvatar = async (
  req: Request,
  res: Response
): Promise<void> => {
  if (!req.file) {
    sendError(res, 400, "Please provide an image file under the 'avatar' field.");
    return;
  }

  const apiKey = env.imgbbApiKey || process.env.IMGBB_API_KEY || "";
  if (!apiKey) {
    sendError(res, 503, "Avatar upload service is not configured. Set IMGBB_API_KEY in server .env.");
    return;
  }

  try {
    const base64Image = req.file.buffer.toString("base64");
    const params = new URLSearchParams();
    params.append("image", base64Image);

    const imgbbRes = await fetch(
      `https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        body: params,
      }
    );

    const payload = (await imgbbRes.json()) as ImgBBResponse;

    if (!imgbbRes.ok || !payload.success || !payload.data) {
      sendError(res, 502, payload.error?.message || "Failed to upload image to ImgBB.");
      return;
    }

    const hostedUrl = payload.data.display_url || payload.data.url;
    if (!hostedUrl) {
      sendError(res, 502, "Image upload succeeded but did not return a hosted URL.");
      return;
    }

    res.status(200).json({
      status: "ok",
      url: hostedUrl,
    });
  } catch {
    sendError(res, 502, "Unable to reach ImgBB upload service. Please try again.");
  }
};

const MAX_LICENSE_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_LICENSE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

const uploadLicenseMulter = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_LICENSE_BYTES },
  fileFilter: (_req, file, callback) => {
    if (!ALLOWED_LICENSE_MIMES.has(file.mimetype)) {
      callback(
        new Error("Only JPEG, PNG, WebP images or PDF files are allowed.")
      );
      return;
    }
    callback(null, true);
  },
}).single("document");

export const handleLicenseUploadMiddleware = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  uploadLicenseMulter(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      sendError(res, 400, "License document must be 2 MB or smaller.");
      return;
    }
    sendError(
      res,
      400,
      err instanceof Error ? err.message : "Invalid license document file."
    );
  });
};

export const uploadLicenseDocument = async (
  req: Request,
  res: Response
): Promise<void> => {
  if (!req.file) {
    sendError(
      res,
      400,
      "Please attach an image or PDF under the 'document' field."
    );
    return;
  }

  const base64Data = req.file.buffer.toString("base64");
  const isImage = req.file.mimetype.startsWith("image/");
  const apiKey = env.imgbbApiKey || process.env.IMGBB_API_KEY || "";

  if (isImage && apiKey) {
    try {
      const params = new URLSearchParams();
      params.append("image", base64Data);
      const imgbbRes = await fetch(
        `https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`,
        { method: "POST", body: params }
      );
      const payload = (await imgbbRes.json()) as ImgBBResponse;
      const hostedUrl = payload.data?.display_url || payload.data?.url;
      if (imgbbRes.ok && payload.success && hostedUrl) {
        res.status(200).json({
          status: "ok",
          url: hostedUrl,
          mimeType: req.file.mimetype,
        });
        return;
      }
    } catch {
      // Fall through to safe data URL so registration never breaks
    }
  }

  res.status(200).json({
    status: "ok",
    url: `data:${req.file.mimetype};base64,${base64Data}`,
    mimeType: req.file.mimetype,
  });
};

export const uploadOnboardingPhoto = async (
  req: Request,
  res: Response
): Promise<void> => {
  if (!req.file) {
    sendError(res, 400, "Please provide an image file under the 'avatar' field.");
    return;
  }

  const base64Image = req.file.buffer.toString("base64");
  const apiKey = env.imgbbApiKey || process.env.IMGBB_API_KEY || "";

  if (apiKey) {
    try {
      const params = new URLSearchParams();
      params.append("image", base64Image);
      const imgbbRes = await fetch(
        `https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`,
        { method: "POST", body: params }
      );
      const payload = (await imgbbRes.json()) as ImgBBResponse;
      const hostedUrl = payload.data?.display_url || payload.data?.url;
      if (imgbbRes.ok && payload.success && hostedUrl) {
        res.status(200).json({
          status: "ok",
          url: hostedUrl,
        });
        return;
      }
    } catch {
      // Fallback to safe data URL so registration works even without ImgBB key
    }
  }

  res.status(200).json({
    status: "ok",
    url: `data:${req.file.mimetype};base64,${base64Image}`,
  });
};
