import mongoose, { type Document, type Model, Schema } from "mongoose";

export const APPOINTMENT_STATUSES = [
  "Pending",
  "Confirmed",
  "Completed",
  "Cancelled",
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

export const PAYMENT_STATUSES = ["Paid", "Unpaid"] as const;
export type AppointmentPaymentStatus = (typeof PAYMENT_STATUSES)[number];

export interface IAppointment extends Document {
  patient: mongoose.Types.ObjectId;
  doctor: mongoose.Types.ObjectId;
  slot?: mongoose.Types.ObjectId;
  date: Date;
  slotTime: string;
  status: AppointmentStatus;
  paymentStatus: AppointmentPaymentStatus;
  transactionId?: string;
  consultationFee: number;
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
    status: {
      type: String,
      enum: APPOINTMENT_STATUSES,
      default: "Pending",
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
    consultationFee: {
      type: Number,
      required: [true, "Consultation fee is required"],
      min: [0, "Consultation fee cannot be negative"],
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

export const Appointment: Model<IAppointment> =
  (mongoose.models.Appointment as Model<IAppointment> | undefined) ||
  mongoose.model<IAppointment>("Appointment", appointmentSchema);
