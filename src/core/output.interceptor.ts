import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import { Observable, map } from 'rxjs';

export type SuccessOutput = {
  code: 'success';
  message: string;
  payload: unknown;
};

/**
 * Wraps every successful HTTP response as `{ code: 'success', message: '', payload }`.
 * File downloads (`StreamableFile`) pass through untouched.
 */
@Injectable()
export class OutputInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    return next
      .handle()
      .pipe(
        map((payload: unknown): unknown =>
          payload instanceof StreamableFile
            ? payload
            : toSuccessOutput(payload),
        ),
      );
  }
}

export function toSuccessOutput(payload: unknown): SuccessOutput {
  return { code: 'success', message: '', payload: payload ?? null };
}
