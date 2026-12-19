import mongoose, { type Document, type Model, Schema } from "mongoose";

export const TRANSACTION_STATUSES = ["Paid", "Unpaid", "Failed"] as const;
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number];

export interface ITransaction extends Document {
  patient: mongoose.Types.ObjectId;
  doctor?: mongoose.Types.ObjectId;
  appointment?: mongoose.Types.ObjectId;
  amount: number;
  method: string;
  transactionId: string;
  cardLast4?: string;
  status: TransactionStatus;
  createdAt: Date;
}

const transactionSchema = new Schema<ITransaction>(
  {
    patient: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Patient is required"],
    },
    doctor: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: undefined,
    },
    appointment: {
      type: Schema.Types.ObjectId,
      ref: "Appointment",
      default: undefined,
    },
    amount: {
      type: Number,
      required: [true, "Transaction amount is required"],
      min: [0, "Transaction amount cannot be negative"],
    },
    method: {
      type: String,
      required: [true, "Payment method is required"],
      trim: true,
    },
    transactionId: {
      type: String,
      required: [true, "Transaction ID is required"],
      unique: true,
      trim: true,
    },
    cardLast4: {
      type: String,
      trim: true,
      default: undefined,
    },
    status: {
      type: String,
      enum: TRANSACTION_STATUSES,
      default: "Unpaid",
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

export const Transaction: Model<ITransaction> =
  (mongoose.models.Transaction as Model<ITransaction> | undefined) ||
  mongoose.model<ITransaction>("Transaction", transactionSchema);
