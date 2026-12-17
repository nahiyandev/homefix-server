import type { Request, Response } from "express";
import { ContactMessage } from "../models/contact.model";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const createContactMessage = async (
  req: Request,
  res: Response
): Promise<void> => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const subject = typeof body.subject === "string" ? body.subject.trim() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";

  if (!name || name.length < 2) {
    res.status(400).json({
      status: "error",
      message: "Please enter your name.",
    });
    return;
  }

  if (!email || !EMAIL_PATTERN.test(email)) {
    res.status(400).json({
      status: "error",
      message: "Please enter a valid email address.",
    });
    return;
  }

  if (!subject || subject.length < 2) {
    res.status(400).json({
      status: "error",
      message: "Please enter a subject for your message.",
    });
    return;
  }

  if (!message || message.length < 5) {
    res.status(400).json({
      status: "error",
      message: "Please write a message with at least 5 characters.",
    });
    return;
  }

  try {
    const contact = await ContactMessage.create({
      name,
      email,
      subject,
      message,
    });

    res.status(201).json({
      status: "ok",
      contact: {
        id: String(contact._id),
        name: contact.name,
        email: contact.email,
        subject: contact.subject,
        message: contact.message,
        createdAt: contact.createdAt,
      },
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to save contact message.",
    });
  }
};

export const getAdminContacts = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const rawPage = Number(req.query.page);
    const rawLimit = Number(req.query.limit);
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const limit =
      Number.isFinite(rawLimit) && rawLimit >= 1
        ? Math.min(Math.floor(rawLimit), 50)
        : 12;
    const skip = (page - 1) * limit;

    const [contacts, total] = await Promise.all([
      ContactMessage.find({})
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      ContactMessage.countDocuments({}),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / limit));

    res.status(200).json({
      status: "ok",
      contacts: contacts.map((item) => ({
        id: String(item._id),
        name: item.name,
        email: item.email,
        subject: item.subject,
        message: item.message,
        createdAt: item.createdAt,
      })),
      total,
      page,
      limit,
      totalPages,
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load contact messages.",
    });
  }
};
