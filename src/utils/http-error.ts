import crypto from "crypto";
import type { Response } from "express";

export type ErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "SLOT_ALREADY_BOOKED"
  | "BOOKING_NOT_PAYABLE"
  | "CONFLICT"
  | "RATE_LIMIT_EXCEEDED"
  | "BAD_GATEWAY"
  | "INTERNAL_ERROR";

export interface ErrorEnvelope {
  error: {
    code: ErrorCode;
    message: string;
    requestId: string;
  };
}

export const createRequestId = (): string => `req_${crypto.randomUUID()}`;

export const defaultErrorCodeForStatus = (status: number): ErrorCode => {
  switch (status) {
    case 400:
      return "VALIDATION_ERROR";
    case 401:
      return "UNAUTHENTICATED";
    case 403:
      return "FORBIDDEN";
    case 404:
      return "NOT_FOUND";
    case 409:
      return "CONFLICT";
    case 429:
      return "RATE_LIMIT_EXCEEDED";
    case 502:
      return "BAD_GATEWAY";
    default:
      return "INTERNAL_ERROR";
  }
};

export const sendError = (
  res: Response,
  status: number,
  message: string,
  code?: ErrorCode
): void => {
  const resolvedCode = code ?? defaultErrorCodeForStatus(status);
  const body: ErrorEnvelope = {
    error: {
      code: resolvedCode,
      message,
      requestId: createRequestId(),
    },
  };
  res.status(status).json(body);
};
