export const SERVER_OWNED_FIELDS = [
  "role",
  "status",
  "isVerified",
  "isSuspended",
  "rejectionReason",
  "rating",
  "totalReviews",
  "averageRating",
  "reviewCount",
  "paymentStatus",
  "transactionId",
  "isBooked",
] as const;

export type FieldGuardResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; forbiddenField: string; message: string };

/**
 * Enforces an explicit ALLOWED_FIELDS allowlist on request bodies.
 * - Rejects any server-owned or protected field that is not in `allowedFields` (403).
 * - Strips any other unrecognized extra keys so only allowlisted fields reach controllers/models.
 */
export const validateAllowedBody = (
  rawBody: unknown,
  allowedFields: readonly string[],
  extraProtectedFields: readonly string[] = []
): FieldGuardResult => {
  const source =
    rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
      ? (rawBody as Record<string, unknown>)
      : {};

  const allowedSet = new Set<string>(allowedFields);
  const protectedSet = new Set<string>([
    ...SERVER_OWNED_FIELDS,
    ...extraProtectedFields,
  ]);

  for (const key of Object.keys(source)) {
    if (source[key] === undefined) continue;
    if (!allowedSet.has(key) && protectedSet.has(key)) {
      return {
        ok: false,
        forbiddenField: key,
        message: `Field '${key}' cannot be modified by clients.`,
      };
    }
  }

  const data: Record<string, unknown> = {};
  for (const field of allowedFields) {
    if (field in source && source[field] !== undefined) {
      data[field] = source[field];
    }
  }

  return { ok: true, data };
};
