import mongoose, { type Document, type Model, Schema } from "mongoose";

export interface IWishlist extends Document {
  Customer: mongoose.Types.ObjectId;
  Provider: mongoose.Types.ObjectId;
  createdAt: Date;
}

const wishlistSchema = new Schema<IWishlist>(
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

// Guarantees each Customer can save a given specialist at most once
wishlistSchema.index({ Customer: 1, Provider: 1 }, { unique: true });

export const Wishlist: Model<IWishlist> =
  (mongoose.models.Wishlist as Model<IWishlist> | undefined) ||
  mongoose.model<IWishlist>("Wishlist", wishlistSchema);
