import mongoose, { type Document, type Model, Schema } from "mongoose";

export interface IMedicine {
  name: string;
  dosage: string;
  duration: string;
}

export interface IPrescription extends Document {
  Booking: mongoose.Types.ObjectId;
  Provider: mongoose.Types.ObjectId;
  Customer: mongoose.Types.ObjectId;
  medicines: IMedicine[];
  advice?: string;
  createdAt: Date;
}

const medicineSchema = new Schema<IMedicine>(
  {
    name: {
      type: String,
      required: [true, "Medicine name is required"],
      trim: true,
    },
    dosage: {
      type: String,
      required: [true, "Dosage is required"],
      trim: true,
    },
    duration: {
      type: String,
      required: [true, "Duration is required"],
      trim: true,
    },
  },
  { _id: false }
);

const prescriptionSchema = new Schema<IPrescription>(
  {
    Booking: {
      type: Schema.Types.ObjectId,
      ref: "Booking",
      required: [true, "Booking is required"],
    },
    Provider: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Provider is required"],
    },
    Customer: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Customer is required"],
    },
    medicines: {
      type: [medicineSchema],
      required: true,
      validate: {
        validator: (items: IMedicine[]) => Array.isArray(items) && items.length > 0,
        message: "At least one medicine is required",
      },
    },
    advice: {
      type: String,
      trim: true,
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

export const Prescription: Model<IPrescription> =
  (mongoose.models.Prescription as Model<IPrescription> | undefined) ||
  mongoose.model<IPrescription>("Prescription", prescriptionSchema);
