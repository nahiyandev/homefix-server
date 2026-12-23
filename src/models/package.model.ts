import mongoose, { type Document, type Model, Schema } from "mongoose";

export interface IServicePackage extends Document {
  Provider: mongoose.Types.ObjectId;
  name: string;
  description: string;
  price: number;
  includedItems: string[];
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const servicePackageSchema = new Schema<IServicePackage>(
  {
    Provider: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Provider is required"],
      index: true,
    },
    name: {
      type: String,
      required: [true, "Package name is required"],
      trim: true,
      minlength: [2, "Package name must be at least 2 characters"],
      maxlength: [100, "Package name cannot exceed 100 characters"],
    },
    description: {
      type: String,
      required: [true, "Package description is required"],
      trim: true,
      maxlength: [500, "Description cannot exceed 500 characters"],
    },
    price: {
      type: Number,
      required: [true, "Package price is required"],
      min: [1, "Package price must be at least 1 BDT"],
    },
    includedItems: {
      type: [String],
      required: true,
      validate: {
        validator: (items: string[]) =>
          Array.isArray(items) &&
          items.length > 0 &&
          items.every((item) => typeof item === "string" && item.trim().length > 0),
        message: "At least one included item is required",
      },
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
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

servicePackageSchema.index({ Provider: 1, createdAt: -1 });

export const ServicePackage: Model<IServicePackage> =
  (mongoose.models.ServicePackage as Model<IServicePackage> | undefined) ||
  mongoose.model<IServicePackage>("ServicePackage", servicePackageSchema);
