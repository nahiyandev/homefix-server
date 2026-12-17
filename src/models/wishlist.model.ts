import mongoose, { type Document, type Model, Schema } from "mongoose";

export interface IWishlist extends Document {
  patient: mongoose.Types.ObjectId;
  doctor: mongoose.Types.ObjectId;
  createdAt: Date;
}

const wishlistSchema = new Schema<IWishlist>(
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

// Guarantees each patient can save a given specialist at most once
wishlistSchema.index({ patient: 1, doctor: 1 }, { unique: true });

export const Wishlist: Model<IWishlist> =
  (mongoose.models.Wishlist as Model<IWishlist> | undefined) ||
  mongoose.model<IWishlist>("Wishlist", wishlistSchema);
