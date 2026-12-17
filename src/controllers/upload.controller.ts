import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { env } from "../config/env";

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
        res.status(400).json({
          status: "error",
          message: "Avatar image must be 2 MB or smaller.",
        });
        return;
      }

      res.status(400).json({
        status: "error",
        message: err.message || "Invalid file upload.",
      });
      return;
    }

    const message =
      err instanceof Error ? err.message : "Invalid image file.";
    res.status(400).json({
      status: "error",
      message,
    });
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
    res.status(400).json({
      status: "error",
      message: "Please provide an image file under the 'avatar' field.",
    });
    return;
  }

  const apiKey = env.imgbbApiKey || process.env.IMGBB_API_KEY || "";
  if (!apiKey) {
    res.status(503).json({
      status: "error",
      message:
        "Avatar upload service is not configured. Set IMGBB_API_KEY in server .env.",
    });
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
      res.status(502).json({
        status: "error",
        message:
          payload.error?.message || "Failed to upload image to ImgBB.",
      });
      return;
    }

    const hostedUrl = payload.data.display_url || payload.data.url;
    if (!hostedUrl) {
      res.status(502).json({
        status: "error",
        message: "Image upload succeeded but did not return a hosted URL.",
      });
      return;
    }

    res.status(200).json({
      status: "ok",
      url: hostedUrl,
    });
  } catch {
    res.status(502).json({
      status: "error",
      message: "Unable to reach ImgBB upload service. Please try again.",
    });
  }
};
