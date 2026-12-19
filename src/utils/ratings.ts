import mongoose from "mongoose";
import { APPROVED_REVIEW_FILTER, Review } from "../models/review.model";

export interface DoctorRatingStats {
  averageRating: number | null;
  reviewCount: number;
}

interface RatingAggRow {
  _id: mongoose.Types.ObjectId;
  averageRating: number;
  reviewCount: number;
}

export const getDoctorRatingStatsMap = async (
  doctorIds: mongoose.Types.ObjectId[]
): Promise<Map<string, DoctorRatingStats>> => {
  const result = new Map<string, DoctorRatingStats>();

  if (doctorIds.length === 0) {
    return result;
  }

  const rows = await Review.aggregate<RatingAggRow>([
    { $match: { doctor: { $in: doctorIds }, ...APPROVED_REVIEW_FILTER } },
    {
      $group: {
        _id: "$doctor",
        averageRating: { $avg: "$rating" },
        reviewCount: { $sum: 1 },
      },
    },
  ]);

  for (const row of rows) {
    result.set(String(row._id), {
      averageRating: Math.round(row.averageRating * 10) / 10,
      reviewCount: row.reviewCount,
    });
  }

  return result;
};

export const getSingleDoctorRatingStats = async (
  doctorId: mongoose.Types.ObjectId
): Promise<DoctorRatingStats> => {
  const map = await getDoctorRatingStatsMap([doctorId]);
  return map.get(String(doctorId)) ?? { averageRating: null, reviewCount: 0 };
};
