import mongoose, { type Document, type Model } from "mongoose";

export interface ICategory extends Document {
  name: string;
  description?: string;
  createdAt: Date;
  updatedAt: Date;
}

const categorySchema = new mongoose.Schema<ICategory>(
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

categorySchema.index(
  { name: 1 },
  { unique: true, collation: { locale: "en", strength: 2 } }
);

export const Category: Model<ICategory> =
  (mongoose.models.Category as Model<ICategory> | undefined) ||
  mongoose.model<ICategory>("Category", categorySchema);
