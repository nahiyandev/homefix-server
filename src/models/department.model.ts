import mongoose, { type Document, type Model } from "mongoose";

export interface IDepartment extends Document {
  name: string;
  description?: string;
  createdAt: Date;
  updatedAt: Date;
}

const departmentSchema = new mongoose.Schema<IDepartment>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 80,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 300,
      default: undefined,
    },
  },
  {
    timestamps: true,
  }
);

departmentSchema.index(
  { name: 1 },
  { unique: true, collation: { locale: "en", strength: 2 } }
);

export const Department: Model<IDepartment> =
  (mongoose.models.Department as Model<IDepartment> | undefined) ||
  mongoose.model<IDepartment>("Department", departmentSchema);
