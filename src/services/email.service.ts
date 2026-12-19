import nodemailer, { type Transporter } from "nodemailer";
import { env } from "../config/env";

let cachedTransporter: Transporter | null = null;
let warnedMissingSmtp = false;

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export const isEmailConfigured = (): boolean => {
  const host = (process.env.SMTP_HOST || env.smtpHost || "").trim();
  const user = (process.env.SMTP_USER || env.smtpUser || "").trim();
  const pass = (process.env.SMTP_PASS || env.smtpPass || "").trim();
  return Boolean(host && user && pass);
};

const getTransporter = (): Transporter | null => {
  if (!isEmailConfigured()) {
    if (!warnedMissingSmtp) {
      warnedMissingSmtp = true;
      console.warn(
        "[SafeCare Email] SMTP environment variables are not configured; skipping email notifications."
      );
    }
    return null;
  }

  if (!cachedTransporter) {
    const host = (process.env.SMTP_HOST || env.smtpHost).trim();
    const port = Number(process.env.SMTP_PORT) || env.smtpPort || 587;
    const user = (process.env.SMTP_USER || env.smtpUser).trim();
    const pass = (process.env.SMTP_PASS || env.smtpPass).trim();

    cachedTransporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
    });
  }

  return cachedTransporter;
};

const buildEmailLayout = (title: string, bodyHtml: string): string => {
  const logoUrl = `${env.clientUrl}/safecare-logo-white.png`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <tr>
      <td style="background:#0d9488;padding:20px 24px;">
        <table role="presentation" cellspacing="0" cellpadding="0">
          <tr>
            <td style="padding-right:10px;vertical-align:middle;">
              <img src="${escapeHtml(logoUrl)}" alt="SafeCare" width="28" height="28" style="display:block;border:0;" />
            </td>
            <td style="vertical-align:middle;font-size:20px;font-weight:700;color:#ffffff;letter-spacing:-0.3px;">
              SafeCare
            </td>
          </tr>
        </table>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;">
        <h2 style="margin:0 0 14px;font-size:18px;color:#0f172a;">${escapeHtml(title)}</h2>
        ${bodyHtml}
      </td>
    </tr>
    <tr>
      <td style="padding:16px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
        SafeCare — Telehealth &amp; Specialist Care Booking Platform
      </td>
    </tr>
  </table>
</body>
</html>`;
};

export interface EmailSendResult {
  sent: boolean;
  skipped?: boolean;
}

export const sendEmail = async (params: {
  to: string;
  subject: string;
  title: string;
  bodyHtml: string;
}): Promise<EmailSendResult> => {
  if (!params.to || !params.to.includes("@")) {
    return { sent: false, skipped: true };
  }

  const transporter = getTransporter();
  if (!transporter) {
    return { sent: false, skipped: true };
  }

  const from = (
    process.env.SMTP_FROM ||
    env.smtpFrom ||
    process.env.SMTP_USER ||
    env.smtpUser
  ).trim();

  try {
    await transporter.sendMail({
      from: `SafeCare <${from}>`,
      to: params.to,
      subject: params.subject,
      html: buildEmailLayout(params.title, params.bodyHtml),
    });
    return { sent: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown SMTP error";
    console.warn(`[SafeCare Email] Failed to send email: ${msg}`);
    return { sent: false };
  }
};

export const sendBookingConfirmedEmail = async (params: {
  to: string;
  patientName: string;
  doctorName: string;
  date: string;
  slotTime: string;
  mode: string;
  meetingLink?: string;
  clinic?: string;
}): Promise<EmailSendResult> => {
  const locationRow =
    params.mode === "Online"
      ? params.meetingLink
        ? `<p style="margin:8px 0;font-size:14px;"><strong>Consultation Link:</strong> <a href="${escapeHtml(params.meetingLink)}" style="color:#0d9488;">${escapeHtml(params.meetingLink)}</a></p>`
        : ""
      : `<p style="margin:8px 0;font-size:14px;"><strong>Clinic Address:</strong> ${escapeHtml(params.clinic || "...")}</p>`;

  const bodyHtml = `
    <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Hello ${escapeHtml(params.patientName)},</p>
    <p style="margin:0 0 14px;font-size:14px;line-height:1.6;">Your consultation appointment has been confirmed.</p>
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px;">
      <p style="margin:4px 0;font-size:14px;"><strong>Doctor:</strong> ${escapeHtml(params.doctorName)}</p>
      <p style="margin:4px 0;font-size:14px;"><strong>Date:</strong> ${escapeHtml(params.date)}</p>
      <p style="margin:4px 0;font-size:14px;"><strong>Time:</strong> ${escapeHtml(params.slotTime)}</p>
      <p style="margin:4px 0;font-size:14px;"><strong>Mode:</strong> ${escapeHtml(params.mode)}</p>
      ${locationRow}
    </div>
  `;

  return sendEmail({
    to: params.to,
    subject: `Appointment Confirmed — ${params.doctorName} (${params.date})`,
    title: "Appointment Confirmed",
    bodyHtml,
  });
};

export const sendPaymentReceiptEmail = async (params: {
  to: string;
  patientName: string;
  amount: number;
  method: string;
  transactionId: string;
  date: string;
}): Promise<EmailSendResult> => {
  const bodyHtml = `
    <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Hello ${escapeHtml(params.patientName)},</p>
    <p style="margin:0 0 14px;font-size:14px;line-height:1.6;">We have received your consultation payment.</p>
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px;">
      <p style="margin:4px 0;font-size:14px;"><strong>Amount Paid:</strong> BDT ${params.amount.toLocaleString()}</p>
      <p style="margin:4px 0;font-size:14px;"><strong>Payment Method:</strong> ${escapeHtml(params.method)}</p>
      <p style="margin:4px 0;font-size:14px;"><strong>Transaction ID:</strong> ${escapeHtml(params.transactionId)}</p>
      <p style="margin:4px 0;font-size:14px;"><strong>Date:</strong> ${escapeHtml(params.date)}</p>
    </div>
  `;

  return sendEmail({
    to: params.to,
    subject: `Payment Receipt — BDT ${params.amount.toLocaleString()}`,
    title: "Payment Confirmation & Receipt",
    bodyHtml,
  });
};

export const sendDoctorVerifiedEmail = async (params: {
  to: string;
  doctorName: string;
}): Promise<EmailSendResult> => {
  const bodyHtml = `
    <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Hello ${escapeHtml(params.doctorName)},</p>
    <p style="margin:0 0 14px;font-size:14px;line-height:1.6;">Your SafeCare specialist profile has been verified by our administration team. You are now listed in the public directory and can publish consultation slots.</p>
  `;

  return sendEmail({
    to: params.to,
    subject: "Your SafeCare Doctor Profile is Verified",
    title: "Doctor Profile Verified",
    bodyHtml,
  });
};

export const sendAppointmentCancelledEmail = async (params: {
  to: string;
  recipientName: string;
  otherPartyName: string;
  date: string;
  slotTime: string;
}): Promise<EmailSendResult> => {
  const bodyHtml = `
    <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Hello ${escapeHtml(params.recipientName)},</p>
    <p style="margin:0 0 14px;font-size:14px;line-height:1.6;">Your appointment with ${escapeHtml(params.otherPartyName)} scheduled for ${escapeHtml(params.date)} at ${escapeHtml(params.slotTime)} has been cancelled.</p>
  `;

  return sendEmail({
    to: params.to,
    subject: `Appointment Cancelled — ${params.date} (${params.slotTime})`,
    title: "Appointment Cancelled",
    bodyHtml,
  });
};

export const sendPasswordResetEmail = async (params: {
  to: string;
  name: string;
  resetUrl: string;
}): Promise<EmailSendResult> => {
  if (!isEmailConfigured()) {
    console.info(
      `[SafeCare Password Reset] SMTP not configured. Reset link for ${params.to}: ${params.resetUrl}`
    );
    return { sent: false, skipped: true };
  }

  const bodyHtml = `
    <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Hello ${escapeHtml(params.name)},</p>
    <p style="margin:0 0 16px;font-size:14px;line-height:1.6;">We received a request to reset your SafeCare password. This link expires in 1 hour and can only be used once.</p>
    <p style="margin:0 0 16px;">
      <a href="${escapeHtml(params.resetUrl)}" style="display:inline-block;padding:10px 18px;background:#0d9488;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">Reset Password</a>
    </p>
    <p style="margin:0;font-size:12px;color:#64748b;">If you did not request a password reset, you can safely ignore this email.</p>
  `;

  return sendEmail({
    to: params.to,
    subject: "SafeCare — Password Reset Request",
    title: "Reset Your Password",
    bodyHtml,
  });
};

export const sendAppointmentReminderEmail = async (params: {
  to: string;
  recipientName: string;
  otherPartyName: string;
  date: string;
  slotTime: string;
  mode: string;
  meetingLink?: string;
  clinic?: string;
}): Promise<EmailSendResult> => {
  const detailsRow =
    params.mode === "Online" && params.meetingLink
      ? `<p style="margin:4px 0;font-size:14px;"><strong>Consultation Link:</strong> <a href="${escapeHtml(params.meetingLink)}" style="color:#0d9488;">${escapeHtml(params.meetingLink)}</a></p>`
      : params.mode !== "Online"
        ? `<p style="margin:4px 0;font-size:14px;"><strong>Clinic Address:</strong> ${escapeHtml(params.clinic || "...")}</p>`
        : "";

  const bodyHtml = `
    <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Hello ${escapeHtml(params.recipientName)},</p>
    <p style="margin:0 0 14px;font-size:14px;line-height:1.6;">This is a reminder for your upcoming SafeCare appointment within the next 24 hours.</p>
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px;">
      <p style="margin:4px 0;font-size:14px;"><strong>With:</strong> ${escapeHtml(params.otherPartyName)}</p>
      <p style="margin:4px 0;font-size:14px;"><strong>Date:</strong> ${escapeHtml(params.date)}</p>
      <p style="margin:4px 0;font-size:14px;"><strong>Time:</strong> ${escapeHtml(params.slotTime)}</p>
      <p style="margin:4px 0;font-size:14px;"><strong>Mode:</strong> ${escapeHtml(params.mode)}</p>
      ${detailsRow}
    </div>
  `;

  return sendEmail({
    to: params.to,
    subject: `Upcoming Appointment Reminder — ${params.date} at ${params.slotTime}`,
    title: "Appointment Reminder",
    bodyHtml,
  });
};
