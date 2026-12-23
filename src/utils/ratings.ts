import mongoose from "mongoose";
import { APPROVED_REVIEW_FILTER, Review } from "../models/review.model";

export interface ProviderRatingStats {
  averageRating: number | null;
  reviewCount: number;
}

interface RatingAggRow {
  _id: mongoose.Types.ObjectId;
  averageRating: number;
  reviewCount: number;
}

export const getProviderRatingStatsMap = async (
  ProviderIds: mongoose.Types.ObjectId[]
): Promise<Map<string, ProviderRatingStats>> => {
  const result = new Map<string, ProviderRatingStats>();

  if (ProviderIds.length === 0) {
    return result;
  }

  const rows = await Review.aggregate<RatingAggRow>([
    { $match: { Provider: { $in: ProviderIds }, ...APPROVED_REVIEW_FILTER } },
    {
      $group: {
        _id: "$Provider",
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

export const getSingleProviderRatingStats = async (
  ProviderId: mongoose.Types.ObjectId
): Promise<ProviderRatingStats> => {
  const map = await getProviderRatingStatsMap([ProviderId]);
  return map.get(String(ProviderId)) ?? { averageRating: null, reviewCount: 0 };
};
