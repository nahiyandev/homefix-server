import type { Response } from "express";
import mongoose from "mongoose";
import { Notification } from "../models/notification.model";
import type { AuthenticatedRequest } from "../types/auth-request";
import { sendError } from "../utils/http-error";

export const getMyNotifications = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  try {
    const [notifications, unreadCount] = await Promise.all([
      Notification.find({ recipient: req.user._id })
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
      Notification.countDocuments({
        recipient: req.user._id,
        isRead: false,
      }),
    ]);

    res.status(200).json({
      status: "ok",
      unreadCount,
      notifications: notifications.map((item) => ({
        id: String(item._id),
        type: item.type,
        title: item.title,
        message: item.message,
        ...(item.link ? { link: item.link } : {}),
        isRead: Boolean(item.isRead),
        createdAt: item.createdAt,
      })),
    });
  } catch {
    sendError(res, 500, "Failed to load notifications.");
  }
};

export const markNotificationRead = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Notification not found.");
    return;
  }

  try {
    const updated = await Notification.findOneAndUpdate(
      { _id: id, recipient: req.user._id },
      { $set: { isRead: true } },
      { returnDocument: "after" }
    ).lean();

    if (!updated) {
      sendError(res, 404, "Notification not found.");
      return;
    }

    const unreadCount = await Notification.countDocuments({
      recipient: req.user._id,
      isRead: false,
    });

    res.status(200).json({
      status: "ok",
      unreadCount,
      notification: {
        id: String(updated._id),
        type: updated.type,
        title: updated.title,
        message: updated.message,
        ...(updated.link ? { link: updated.link } : {}),
        isRead: Boolean(updated.isRead),
        createdAt: updated.createdAt,
      },
    });
  } catch {
    sendError(res, 500, "Failed to update notification.");
  }
};

export const markAllNotificationsRead = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  try {
    await Notification.updateMany(
      { recipient: req.user._id, isRead: false },
      { $set: { isRead: true } }
    );

    res.status(200).json({
      status: "ok",
      unreadCount: 0,
    });
  } catch {
    sendError(res, 500, "Failed to mark notifications as read.");
  }
};
