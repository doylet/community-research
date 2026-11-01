export const ErrorCode = {
  INVALID_INPUT: "INVALID_INPUT",
  NOT_FOUND: "NOT_FOUND",
  FORBIDDEN: "FORBIDDEN",
  AUTH_CONFIGURATION_ERROR: "AUTH_CONFIGURATION_ERROR",
  UPSTREAM_RATE_LIMIT: "UPSTREAM_RATE_LIMIT",
  UPSTREAM_UNAVAILABLE: "UPSTREAM_UNAVAILABLE",
  INTERNAL_ERROR: "INTERNAL_ERROR",
} as const
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode]

export const HTTP_STATUS: Record<ErrorCode, number> = {
  INVALID_INPUT: 400,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  AUTH_CONFIGURATION_ERROR: 401,
  UPSTREAM_RATE_LIMIT: 429,
  UPSTREAM_UNAVAILABLE: 503,
  INTERNAL_ERROR: 500,
}

export class AppError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public retryable = false,
  ) {
    super(message)
  }
  get status(): number {
    return HTTP_STATUS[this.code]
  }
}

export type Envelope<T> = {
  success: boolean
  request_id: string
  data: T | null
  error: { code: ErrorCode; message: string } | null
  meta: { retries: number; version: "v1" }
}

export function success<T>(data: T, retries = 0): Envelope<T> {
  return {
    success: true,
    request_id: crypto.randomUUID(),
    data,
    error: null,
    meta: { retries, version: "v1" },
  }
}

export function failure(err: unknown, retries = 0): Envelope<never> {
  const e =
    err instanceof AppError ? err : new AppError(ErrorCode.INTERNAL_ERROR, "Unexpected internal error")
  return {
    success: false,
    request_id: crypto.randomUUID(),
    data: null,
    error: { code: e.code, message: e.message },
    meta: { retries, version: "v1" },
  }
}
