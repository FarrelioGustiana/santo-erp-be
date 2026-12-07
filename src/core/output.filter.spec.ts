import {
  ConflictException,
  HttpException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { toErrorOutput } from './output.filter.js';

describe('toErrorOutput', () => {
  it('uses the code, message and errors carried by the exception', () => {
    const exception = new ConflictException({
      code: 'product_name_taken',
      message: 'Nama produk sudah dipakai',
      errors: [{ field: 'name' }],
    });

    expect(toErrorOutput(exception)).toEqual({
      status: 409,
      body: {
        code: 'product_name_taken',
        message: 'Nama produk sudah dipakai',
        errors: [{ field: 'name' }],
      },
    });
  });

  it('falls back to a code derived from the status', () => {
    expect(toErrorOutput(new NotFoundException('Product not found'))).toEqual({
      status: 404,
      body: { code: 'not_found', message: 'Product not found', errors: [] },
    });
  });

  it('handles a plain string response', () => {
    expect(toErrorOutput(new HttpException('Slow down', 429))).toEqual({
      status: 429,
      body: { code: 'too_many_requests', message: 'Slow down', errors: [] },
    });
  });

  it('joins an array message into one string', () => {
    const exception = new UnprocessableEntityException({
      message: ['name is required', 'price must be positive'],
    });

    expect(toErrorOutput(exception).body).toEqual({
      code: 'validation_error',
      message: 'name is required, price must be positive',
      errors: [],
    });
  });

  it('hides the details of an unexpected error', () => {
    const output = toErrorOutput(
      new Error('relation "products" does not exist'),
    );

    expect(output).toEqual({
      status: 500,
      body: {
        code: 'internal_server_error',
        message: 'Internal server error',
        errors: [],
      },
    });
  });

  it('treats a thrown non-error value as a 500', () => {
    expect(toErrorOutput('boom').status).toBe(500);
  });
});
