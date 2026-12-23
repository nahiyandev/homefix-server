import mongoose, { type Document, type Model, Schema } from "mongoose";

export const SLOT_MODES = ["Online", "Offline", "In-Person"] as const;
export type SlotMode = (typeof SLOT_MODES)[number];

export interface ISlot extends Document {
  Provider: mongoose.Types.ObjectId;
  date: Date;
  startTime: string;
  endTime: string;
  fee: number;
  mode: SlotMode;
  isBooked: boolean;
  createdAt: Date;
}

const slotSchema = new Schema<ISlot>(
  {
    Provider: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Provider is required"],
    },
    date: {
      type: Date,
      required: [true, "Slot date is required"],
    },
    startTime: {
      type: String,
      required: [true, "Start time is required"],
      trim: true,
    },
    endTime: {
      type: String,
      required: [true, "End time is required"],
      trim: true,
    },
    fee: {
      type: Number,
      required: [true, "Consultation fee is required"],
      min: [1, "Fee must be a positive number"],
    },
    mode: {
      type: String,
      enum: SLOT_MODES,
      default: "In-Person",
    },
    isBooked: {
      type: Boolean,
      default: false,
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

export const Slot: Model<ISlot> =
  (mongoose.models.Slot as Model<ISlot> | undefined) ||
  mongoose.model<ISlot>("Slot", slotSchema);
