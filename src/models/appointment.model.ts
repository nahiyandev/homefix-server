import mongoose, { type Document, type Model, Schema } from "mongoose";

export const APPOINTMENT_STATUSES = [
  "Pending",
  "Confirmed",
  "In-Progress",
  "Completed",
  "Cancelled",
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

export const ATTENDANCE_STATUSES = [
  "Not Marked",
  "Present",
  "Absent",
] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const PAYMENT_STATUSES = [
  "Paid",
  "Unpaid",
  "Failed",
  "Cancelled",
] as const;
export type AppointmentPaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PENDING_HOLD_DURATION_MS = 30 * 60 * 1000;

export type ConsultationMode = "Online" | "Offline" | "In-Person";

export interface IAppointment extends Document {
  patient: mongoose.Types.ObjectId;
  doctor: mongoose.Types.ObjectId;
  slot?: mongoose.Types.ObjectId;
  date: Date;
  slotTime: string;
  consultationMode?: ConsultationMode;
  contactPhone?: string;
  reason?: string;
  medicalHistory?: string;
  meetingLink?: string;
  status: AppointmentStatus;
  attendance: AttendanceStatus;
  paymentStatus: AppointmentPaymentStatus;
  transactionId?: string;
  stripeSessionId?: string;
  consultationFee: number;
  holdExpiresAt?: Date;
  reminderSentAt?: Date;
  createdAt: Date;
}

const appointmentSchema = new Schema<IAppointment>(
  {
    patient: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Patient is required"],
    },
    doctor: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Doctor is required"],
    },
    slot: {
      type: Schema.Types.ObjectId,
      ref: "Slot",
      default: undefined,
    },
    date: {
      type: Date,
      required: [true, "Appointment date is required"],
    },
    slotTime: {
      type: String,
      required: [true, "Slot time is required"],
      trim: true,
    },
    consultationMode: {
      type: String,
      enum: ["Online", "Offline", "In-Person"],
      default: undefined,
    },
    contactPhone: {
      type: String,
      trim: true,
      default: undefined,
    },
    reason: {
      type: String,
      trim: true,
      default: undefined,
    },
    medicalHistory: {
      type: String,
      trim: true,
      default: undefined,
    },
    meetingLink: {
      type: String,
      trim: true,
      default: undefined,
    },
    status: {
      type: String,
      enum: APPOINTMENT_STATUSES,
      default: "Pending",
    },
    attendance: {
      type: String,
      enum: ATTENDANCE_STATUSES,
      default: "Not Marked",
    },
    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: "Unpaid",
    },
    transactionId: {
      type: String,
      trim: true,
      default: undefined,
    },
    stripeSessionId: {
      type: String,
      trim: true,
      default: undefined,
    },
    consultationFee: {
      type: Number,
      required: [true, "Consultation fee is required"],
      min: [0, "Consultation fee cannot be negative"],
    },
    holdExpiresAt: {
      type: Date,
      default: undefined,
    },
    reminderSentAt: {
      type: Date,
      default: undefined,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    versionKey: false,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        ret.id = String(ret._id);
        delete ret._id;
        return ret;
      },
    },
    toObject: {
      transform: (_doc, ret: Record<string, unknown>) => {
        ret.id = String(ret._id);
        delete ret._id;
        return ret;
      },
    },
  }
);

// Atomic DB-level guard preventing double-booked Confirmed appointments for the same doctor + date + slot
appointmentSchema.index(
  { doctor: 1, date: 1, slot: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: "Confirmed",
      slot: { $exists: true },
    },
  }
);

appointmentSchema.index({ status: 1, paymentStatus: 1, holdExpiresAt: 1 });

export const Appointment: Model<IAppointment> =
  (mongoose.models.Appointment as Model<IAppointment> | undefined) ||
  mongoose.model<IAppointment>("Appointment", appointmentSchema);
