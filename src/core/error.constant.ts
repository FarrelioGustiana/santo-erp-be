import { HttpStatus } from '@nestjs/common';

/**
 * Stable snake_case error codes returned in the error envelope
 * `{ code, message, errors }`. The frontend matches on these, never on the
 * message text, so add a code here instead of inventing one inline.
 */
export const ERROR_CODE = {
  BAD_REQUEST: 'bad_request',
  UNAUTHORIZED: 'unauthorized',
  FORBIDDEN: 'forbidden',
  NOT_FOUND: 'not_found',
  CONFLICT: 'conflict',
  VALIDATION_ERROR: 'validation_error',
  TOO_MANY_REQUESTS: 'too_many_requests',
  SERVICE_UNAVAILABLE: 'service_unavailable',
  INTERNAL_SERVER_ERROR: 'internal_server_error',
} as const;

export type ErrorCode = (typeof ERROR_CODE)[keyof typeof ERROR_CODE];

const STATUS_TO_CODE: Record<number, ErrorCode> = {
  [HttpStatus.BAD_REQUEST]: ERROR_CODE.BAD_REQUEST,
  [HttpStatus.UNAUTHORIZED]: ERROR_CODE.UNAUTHORIZED,
  [HttpStatus.FORBIDDEN]: ERROR_CODE.FORBIDDEN,
  [HttpStatus.NOT_FOUND]: ERROR_CODE.NOT_FOUND,
  [HttpStatus.CONFLICT]: ERROR_CODE.CONFLICT,
  [HttpStatus.UNPROCESSABLE_ENTITY]: ERROR_CODE.VALIDATION_ERROR,
  [HttpStatus.TOO_MANY_REQUESTS]: ERROR_CODE.TOO_MANY_REQUESTS,
  [HttpStatus.SERVICE_UNAVAILABLE]: ERROR_CODE.SERVICE_UNAVAILABLE,
};

/** Fallback code for an exception that did not carry its own `code`. */
export function errorCodeForStatus(status: number): string {
  const known = STATUS_TO_CODE[status];
  if (known) return known;

  return status >= 500
    ? ERROR_CODE.INTERNAL_SERVER_ERROR
    : ERROR_CODE.BAD_REQUEST;
}
