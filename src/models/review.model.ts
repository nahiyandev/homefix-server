import mongoose, { type Document, type Model, Schema } from "mongoose";

export const REVIEW_MODERATION_STATUSES = [
  "pending",
  "approved",
  "rejected",
] as const;
export type ReviewModerationStatus =
  (typeof REVIEW_MODERATION_STATUSES)[number];

// Existing reviews written before moderation have no moderationStatus field and stay approved
export const APPROVED_REVIEW_FILTER: Record<string, unknown> = {
  $or: [
    { moderationStatus: "approved" },
    { moderationStatus: { $exists: false } },
  ],
};

export interface IReview extends Document {
  patient: mongoose.Types.ObjectId;
  doctor: mongoose.Types.ObjectId;
  appointment: mongoose.Types.ObjectId;
  rating: number;
  feedback: string;
  moderationStatus: ReviewModerationStatus;
  createdAt: Date;
}

const reviewSchema = new Schema<IReview>(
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
    appointment: {
      type: Schema.Types.ObjectId,
      ref: "Appointment",
      required: [true, "Appointment is required"],
    },
    rating: {
      type: Number,
      required: [true, "Rating is required"],
      min: [1, "Rating must be at least 1"],
      max: [5, "Rating cannot exceed 5"],
    },
    feedback: {
      type: String,
      required: [true, "Feedback is required"],
      trim: true,
    },
    moderationStatus: {
      type: String,
      enum: REVIEW_MODERATION_STATUSES,
      default: "pending",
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

// Guarantees one review per patient per appointment
reviewSchema.index({ patient: 1, appointment: 1 }, { unique: true });

export const Review: Model<IReview> =
  (mongoose.models.Review as Model<IReview> | undefined) ||
  mongoose.model<IReview>("Review", reviewSchema);
