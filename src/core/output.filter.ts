import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { ERROR_CODE, errorCodeForStatus } from './error.constant.js';

export type ErrorOutput = { code: string; message: string; errors: unknown[] };

/**
 * Turns every thrown error into `{ code, message, errors }` with the right
 * HTTP status.
 *
 * To return a specific code, throw a Nest exception with an object body:
 * `throw new NotFoundException({ code: 'product_not_found', message: '...' })`.
 * Anything that is not an `HttpException` becomes a 500 with a generic
 * message; the real error is logged, never sent to the client.
 */
@Catch()
export class OutputExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(OutputExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') {
      throw exception;
    }

    const { status, body } = toErrorOutput(exception);

    if (status >= 500) {
      const stack = exception instanceof Error ? exception.stack : undefined;
      this.logger.error(
        `${status} ${body.code}: ${describe(exception)}`,
        stack,
      );
    }

    host.switchToHttp().getResponse<Response>().status(status).json(body);
  }
}

export function toErrorOutput(exception: unknown): {
  status: number;
  body: ErrorOutput;
} {
  if (!(exception instanceof HttpException)) {
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: {
        code: ERROR_CODE.INTERNAL_SERVER_ERROR,
        message: 'Internal server error',
        errors: [],
      },
    };
  }

  const status = exception.getStatus();
  const response = exception.getResponse();

  if (typeof response === 'string') {
    return {
      status,
      body: { code: errorCodeForStatus(status), message: response, errors: [] },
    };
  }

  const detail = response as Record<string, unknown>;

  return {
    status,
    body: {
      // `errorCode` is what @nestjs/authentication puts on its 401s (e.g. missing_credentials).
      code:
        typeof detail.code === 'string'
          ? detail.code
          : typeof detail.errorCode === 'string'
            ? detail.errorCode
            : errorCodeForStatus(status),
      message: toMessage(detail.message, exception.message),
      errors: Array.isArray(detail.errors) ? detail.errors : [],
    },
  };
}

function toMessage(value: unknown, fallback: string): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(String).join(', ');
  return fallback;
}

function describe(exception: unknown): string {
  return exception instanceof Error ? exception.message : String(exception);
}
