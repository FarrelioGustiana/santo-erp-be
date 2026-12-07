import {
  Injectable,
  UnprocessableEntityException,
  ValidationError,
  ValidationPipe,
} from '@nestjs/common';
import { ERROR_CODE } from './error.constant.js';

export type FieldError = { field: string; messages: string[] };

/**
 * Validates request classes from `*.contract.ts` (class-validator).
 *
 * - `whitelist`: properties without a validation decorator are dropped.
 * - `transform`: the handler receives an instance of the request class.
 * - A failure answers HTTP 422 with `{ code: 'validation_error', message, errors: [{ field, messages }] }`.
 */
@Injectable()
export class ValidateInputPipe extends ValidationPipe {
  constructor() {
    super({
      whitelist: true,
      transform: true,
      exceptionFactory: (errors: ValidationError[]) =>
        new UnprocessableEntityException({
          code: ERROR_CODE.VALIDATION_ERROR,
          message: 'Validation failed',
          errors: flattenValidationErrors(errors),
        }),
    });
  }
}

/** Flattens nested errors into dotted paths: `items.0.quantity`. */
export function flattenValidationErrors(
  errors: ValidationError[],
  parentPath = '',
): FieldError[] {
  return errors.flatMap((error) => {
    const field = parentPath
      ? `${parentPath}.${error.property}`
      : error.property;
    const messages = Object.values(error.constraints ?? {});
    const own: FieldError[] = messages.length > 0 ? [{ field, messages }] : [];

    return [...own, ...flattenValidationErrors(error.children ?? [], field)];
  });
}
