import mongoose, { type Document, type Model, Schema } from "mongoose";

export const Booking_STATUSES = [
  "Pending",
  "Confirmed",
  "In-Progress",
  "Completed",
  "Cancelled",
] as const;
export type BookingStatus = (typeof Booking_STATUSES)[number];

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
export type BookingPaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PENDING_HOLD_DURATION_MS = 30 * 60 * 1000;

export type ConsultationMode = "Online" | "Offline" | "In-Person";

export interface IBookingServicePackage {
  packageId?: mongoose.Types.ObjectId;
  name: string;
  price: number;
  includedItems: string[];
}

export interface IBooking extends Document {
  Customer: mongoose.Types.ObjectId;
  Provider: mongoose.Types.ObjectId;
  slot?: mongoose.Types.ObjectId;
  servicePackage?: IBookingServicePackage;
  date: Date;
  slotTime: string;
  consultationMode?: ConsultationMode;
  contactPhone?: string;
  reason?: string;
  medicalHistory?: string;
  meetingLink?: string;
  status: BookingStatus;
  attendance: AttendanceStatus;
  paymentStatus: BookingPaymentStatus;
  transactionId?: string;
  stripeSessionId?: string;
  consultationFee: number;
  holdExpiresAt?: Date;
  reminderSentAt?: Date;
  createdAt: Date;
}

const BookingSchema = new Schema<IBooking>(
  {
    Customer: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Customer is required"],
    },
    Provider: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Provider is required"],
    },
    slot: {
      type: Schema.Types.ObjectId,
      ref: "Slot",
      default: undefined,
    },
    servicePackage: {
      type: {
        packageId: {
          type: Schema.Types.ObjectId,
          ref: "ServicePackage",
          default: undefined,
        },
        name: { type: String, required: true, trim: true },
        price: { type: Number, required: true, min: 0 },
        includedItems: { type: [String], default: [] },
      },
      _id: false,
      default: undefined,
    },
    date: {
      type: Date,
      required: [true, "Booking date is required"],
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
      enum: Booking_STATUSES,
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
      required: [true, "Service fee is required"],
      min: [0, "Service fee cannot be negative"],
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

// Atomic DB-level guard preventing double-booked Confirmed Bookings for the same Provider + date + slot
BookingSchema.index(
  { Provider: 1, date: 1, slot: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: "Confirmed",
      slot: { $exists: true },
    },
  }
);

BookingSchema.index({ status: 1, paymentStatus: 1, holdExpiresAt: 1 });

export const Booking: Model<IBooking> =
  (mongoose.models.Booking as Model<IBooking> | undefined) ||
  mongoose.model<IBooking>("Booking", BookingSchema);
