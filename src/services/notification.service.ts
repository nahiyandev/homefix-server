import mongoose from "mongoose";
import {
  Notification,
  type NotificationType,
} from "../models/notification.model";
import { User } from "../models/user.model";

export interface CreateNotificationInput {
  recipient: mongoose.Types.ObjectId | string;
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
}

export const createNotification = async (
  input: CreateNotificationInput
): Promise<void> => {
  try {
    await Notification.create({
      recipient: input.recipient,
      type: input.type,
      title: input.title,
      message: input.message,
      ...(input.link ? { link: input.link } : {}),
    });
  } catch (error) {
    // Non-fatal: notification persistence must never break core booking/payment flows
    console.warn(
      "[SafeCare Notification] Failed to create notification:",
      error instanceof Error ? error.message : String(error)
    );
  }
};

export const notifyAdmins = async (
  input: Omit<CreateNotificationInput, "recipient">
): Promise<void> => {
  try {
    const admins = await User.find({
      role: "admin",
      isSuspended: { $ne: true },
    })
      .select("_id")
      .lean();

    if (admins.length === 0) return;

    await Notification.insertMany(
      admins.map((admin) => ({
        recipient: admin._id,
        type: input.type,
        title: input.title,
        message: input.message,
        ...(input.link ? { link: input.link } : {}),
        isRead: false,
      }))
    );
  } catch (error) {
    console.warn(
      "[SafeCare Notification] Failed to notify admins:",
      error instanceof Error ? error.message : String(error)
    );
  }
};
