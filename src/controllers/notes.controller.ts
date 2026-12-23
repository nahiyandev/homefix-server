import fs from "node:fs";
import path from "node:path";
import type { Response } from "express";
import mongoose from "mongoose";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { Booking } from "../models/Booking.model";
import type { AuthenticatedRequest } from "../types/auth-request";
import { sendError } from "../utils/http-error";

interface PopulatedPerson {
  _id: mongoose.Types.ObjectId;
  name: string;
  email?: string;
  phone?: string;
  category?: string;
  serviceArea?: string;
  clinic?: string;
  location?: string;
  licenseNumber?: string;
}

const MISSING = "...";

const sanitizePdfText = (input: string): string => {
  return input
    .replace(/\u09F3/g, "BDT ")
    .replace(
      /[^\x20-\x7E\xA0-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]/g,
      ""
    )
    .trim();
};

const displayVal = (value?: string | null): string => {
  const cleaned = typeof value === "string" ? sanitizePdfText(value) : "";
  return cleaned || MISSING;
};

const wrapLines = (
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number
): string[] => {
  const safe = sanitizePdfText(text);
  if (!safe) return [];
  const words = safe.split(/\s+/);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
};

const hexRgb = (hex: string) => {
  const clean = hex.replace("#", "");
  return rgb(
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255
  );
};

const loadLogoBytes = (): Buffer | null => {
  const candidates = [
    path.resolve(process.cwd(), "assets", "HomeFix-logo-white.png"),
    path.resolve(__dirname, "../../assets/HomeFix-logo-white.png"),
  ];
  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        return fs.readFileSync(filePath);
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
};

const formatUtcDate = (date: Date): string =>
  date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

export const downloadServiceNotesPdf = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Booking not found.");
    return;
  }

  try {
    const booking = await Booking.findById(id)
      .populate("Customer", "name email phone")
      .populate("Provider", "name category serviceArea clinic location licenseNumber")
      .populate("slot", "mode");

    if (!booking) {
      sendError(res, 404, "Booking not found.");
      return;
    }

    const CustomerObj = booking.Customer as unknown as PopulatedPerson | null;
    const ProviderObj = booking.Provider as unknown as PopulatedPerson | null;
    const slotObj = booking.slot as unknown as { mode?: string } | null;

    const userId = String(req.user._id);
    const isAuthorized =
      req.user.role === "admin" ||
      (CustomerObj && String(CustomerObj._id) === userId) ||
      (ProviderObj && String(ProviderObj._id) === userId);

    if (!isAuthorized) {
      sendError(
        res,
        403,
        "You do not have permission to download these service notes.",
        "FORBIDDEN"
      );
      return;
    }

    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]); // A4
    const { width, height } = page.getSize();

    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const tealPrimary = hexRgb("#0d9488");
    const tealDark = hexRgb("#115e59");
    const tealTint = hexRgb("#f0fdfa");
    const slate900 = hexRgb("#0f172a");
    const slate600 = hexRgb("#475569");
    const slateBorder = hexRgb("#cbd5e1");
    const white = rgb(1, 1, 1);

    // Top Header Banner
    const headerH = 86;
    page.drawRectangle({
      x: 0,
      y: height - headerH,
      width,
      height: headerH,
      color: tealPrimary,
    });

    const logoBytes = loadLogoBytes();
    let titleStartX = 42;
    if (logoBytes) {
      try {
        const logoImg = await pdfDoc.embedPng(logoBytes);
        page.drawImage(logoImg, {
          x: 42,
          y: height - 62,
          width: 36,
          height: 36,
        });
        titleStartX = 88;
      } catch {
        // Fallback without logo
      }
    }

    page.drawText("HomeFix", {
      x: titleStartX,
      y: height - 42,
      size: 20,
      font: fontBold,
      color: white,
    });
    page.drawText("SERVICE BOOKING SUMMARY & NOTES", {
      x: titleStartX,
      y: height - 60,
      size: 9.5,
      font: fontBold,
      color: rgb(0.85, 0.98, 0.96),
    });

    const refCode = `HF-${String(booking._id).slice(-8).toUpperCase()}`;
    const refText = `Ref: ${refCode}`;
    const refWidth = fontBold.widthOfTextAtSize(refText, 10);
    page.drawText(refText, {
      x: width - 42 - refWidth,
      y: height - 42,
      size: 10,
      font: fontBold,
      color: white,
    });

    const statusLine = `Status: ${booking.status} | Attendance: ${booking.attendance || "Not Marked"}`;
    const statusWidth = fontRegular.widthOfTextAtSize(statusLine, 8.5);
    page.drawText(statusLine, {
      x: width - 42 - statusWidth,
      y: height - 58,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.9, 0.99, 0.97),
    });

    let cursorY = height - headerH - 26;
    const marginX = 42;
    const contentW = width - marginX * 2;
    const colGap = 16;
    const colW = (contentW - colGap) / 2;

    // Customer & Provider Info Cards
    const cardH = 104;
    page.drawRectangle({
      x: marginX,
      y: cursorY - cardH,
      width: colW,
      height: cardH,
      color: tealTint,
      borderColor: slateBorder,
      borderWidth: 0.75,
    });
    page.drawRectangle({
      x: marginX + colW + colGap,
      y: cursorY - cardH,
      width: colW,
      height: cardH,
      color: tealTint,
      borderColor: slateBorder,
      borderWidth: 0.75,
    });

    // Customer card text
    page.drawText("CUSTOMER DETAILS", {
      x: marginX + 12,
      y: cursorY - 20,
      size: 8.5,
      font: fontBold,
      color: tealDark,
    });
    page.drawText(displayVal(CustomerObj?.name), {
      x: marginX + 12,
      y: cursorY - 38,
      size: 11.5,
      font: fontBold,
      color: slate900,
    });
    page.drawText(
      `Phone: ${displayVal(booking.contactPhone || CustomerObj?.phone)}`,
      {
        x: marginX + 12,
        y: cursorY - 56,
        size: 9,
        font: fontRegular,
        color: slate600,
      }
    );
    page.drawText(`Date: ${formatUtcDate(booking.date)}`, {
      x: marginX + 12,
      y: cursorY - 72,
      size: 9,
      font: fontRegular,
      color: slate600,
    });
    const modeLabel =
      booking.consultationMode || slotObj?.mode || MISSING;
    page.drawText(`Time: ${displayVal(booking.slotTime)} (${modeLabel})`, {
      x: marginX + 12,
      y: cursorY - 88,
      size: 9,
      font: fontRegular,
      color: slate600,
    });

    // Provider card text
    const rightX = marginX + colW + colGap + 12;
    page.drawText("SERVICE PROVIDER DETAILS", {
      x: rightX,
      y: cursorY - 20,
      size: 8.5,
      font: fontBold,
      color: tealDark,
    });
    page.drawText(displayVal(ProviderObj?.name), {
      x: rightX,
      y: cursorY - 38,
      size: 11.5,
      font: fontBold,
      color: slate900,
    });
    page.drawText(
      `Service Category: ${displayVal(ProviderObj?.category)}`,
      {
        x: rightX,
        y: cursorY - 56,
        size: 9,
        font: fontRegular,
        color: slate600,
      }
    );
    page.drawText(`License / ID: ${displayVal(ProviderObj?.licenseNumber)}`, {
      x: rightX,
      y: cursorY - 72,
      size: 9,
      font: fontRegular,
      color: slate600,
    });
    const areaLoc = [ProviderObj?.serviceArea || ProviderObj?.clinic, ProviderObj?.location]
      .filter(Boolean)
      .join(", ");
    page.drawText(`Service Area: ${displayVal(areaLoc)}`, {
      x: rightX,
      y: cursorY - 88,
      size: 9,
      font: fontRegular,
      color: slate600,
    });

    cursorY -= cardH + 24;

    // Service Notes & Details
    page.drawText("SERVICE REQUEST & WORK NOTES", {
      x: marginX,
      y: cursorY,
      size: 10,
      font: fontBold,
      color: tealDark,
    });
    cursorY -= 8;
    page.drawLine({
      start: { x: marginX, y: cursorY },
      end: { x: width - marginX, y: cursorY },
      thickness: 0.75,
      color: slateBorder,
    });
    cursorY -= 16;

    const reasonText = `Service Description: ${displayVal(booking.reason)}`;
    for (const line of wrapLines(reasonText, fontRegular, 9.5, contentW)) {
      page.drawText(line, {
        x: marginX,
        y: cursorY,
        size: 9.5,
        font: fontRegular,
        color: slate900,
      });
      cursorY -= 14;
    }

    if (booking.medicalHistory) {
      cursorY -= 4;
      const notesText = `Additional Notes: ${displayVal(booking.medicalHistory)}`;
      for (const line of wrapLines(notesText, fontRegular, 9.5, contentW)) {
        page.drawText(line, {
          x: marginX,
          y: cursorY,
          size: 9.5,
          font: fontRegular,
          color: slate600,
        });
        cursorY -= 14;
      }
    }

    // Bottom Footer Bar
    page.drawRectangle({
      x: 0,
      y: 0,
      width,
      height: 44,
      color: tealTint,
    });
    page.drawLine({
      start: { x: 0, y: 44 },
      end: { x: width, y: 44 },
      thickness: 1,
      color: tealPrimary,
    });
    page.drawText(
      `Generated on ${formatUtcDate(new Date())} by HomeFix Home Service Platform.`,
      {
        x: marginX,
        y: 18,
        size: 8,
        font: fontRegular,
        color: slate600,
      }
    );

    const pdfBytes = await pdfDoc.save();
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="HomeFix-Notes-${refCode}.pdf"`
    );
    res.status(200).send(Buffer.from(pdfBytes));
  } catch {
    sendError(res, 500, "Failed to generate service notes PDF.");
  }
};
