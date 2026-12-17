import type { Request } from "express";

export const DEFAULT_PAGE = 1;
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export interface PaginationParams {
  page: number;
  pageSize: number;
  skip: number;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  hasNext: boolean;
}

export interface PaginatedResponse<T> {
  status: "ok";
  data: T[];
  pagination: PaginationMeta;
}

export interface ValidationErrorBody {
  status: "error";
  code: "VALIDATION_ERROR";
  message: string;
}

export type PaginationParseResult =
  | ({ ok: true } & PaginationParams)
  | { ok: false; error: ValidationErrorBody };

const POSITIVE_INT_REGEX = /^\d+$/;

const parsePositiveInteger = (
  raw: unknown,
  fieldName: string,
  defaultValue: number,
  maxValue?: number
): { ok: true; value: number } | { ok: false; error: ValidationErrorBody } => {
  if (raw === undefined) {
    return { ok: true, value: defaultValue };
  }

  if (typeof raw !== "string" || !POSITIVE_INT_REGEX.test(raw.trim())) {
    return {
      ok: false,
      error: {
        status: "error",
        code: "VALIDATION_ERROR",
        message: `${fieldName} must be a positive integer.`,
      },
    };
  }

  const parsed = Number.parseInt(raw.trim(), 10);

  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return {
      ok: false,
      error: {
        status: "error",
        code: "VALIDATION_ERROR",
        message: `${fieldName} must be at least 1.`,
      },
    };
  }

  if (typeof maxValue === "number" && parsed > maxValue) {
    return {
      ok: false,
      error: {
        status: "error",
        code: "VALIDATION_ERROR",
        message: `${fieldName} cannot exceed ${maxValue}.`,
      },
    };
  }

  return { ok: true, value: parsed };
};

export const parsePagination = (
  query: Request["query"] | Record<string, unknown>,
  options?: { defaultPageSize?: number; maxPageSize?: number }
): PaginationParseResult => {
  const defaultPageSize = options?.defaultPageSize ?? DEFAULT_PAGE_SIZE;
  const maxPageSize = options?.maxPageSize ?? MAX_PAGE_SIZE;

  const pageResult = parsePositiveInteger(query.page, "page", DEFAULT_PAGE);
  if (!pageResult.ok) {
    return pageResult;
  }

  const hasPageSize = query.pageSize !== undefined;
  const hasLimit = query.limit !== undefined;
  const rawSize = hasPageSize ? query.pageSize : hasLimit ? query.limit : undefined;
  const sizeFieldName = hasPageSize ? "pageSize" : "limit";

  const pageSizeResult = parsePositiveInteger(
    rawSize,
    sizeFieldName,
    defaultPageSize,
    maxPageSize
  );
  if (!pageSizeResult.ok) {
    return pageSizeResult;
  }

  const page = pageResult.value;
  const pageSize = pageSizeResult.value;

  return {
    ok: true,
    page,
    pageSize,
    skip: (page - 1) * pageSize,
  };
};

export const buildPaginatedResponse = <T>(
  data: T[],
  page: number,
  pageSize: number,
  totalItems: number
): PaginatedResponse<T> => {
  const totalPages = Math.ceil(totalItems / pageSize);

  return {
    status: "ok",
    data,
    pagination: {
      page,
      pageSize,
      totalItems,
      totalPages,
      hasNext: page < totalPages,
    },
  };
};
