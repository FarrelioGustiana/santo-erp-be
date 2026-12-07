import { UnprocessableEntityException } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import { ValidateInputPipe } from './validate.pipe.js';

class ItemRequest {
  @IsInt()
  @Min(1)
  readonly quantity: number;
}

class CreateRequest {
  @IsString()
  @IsNotEmpty()
  readonly name: string;

  @ValidateNested({ each: true })
  @Type(() => ItemRequest)
  readonly items: ItemRequest[];
}

const metadata = { type: 'body', metatype: CreateRequest } as const;

describe('ValidateInputPipe', () => {
  const pipe = new ValidateInputPipe();

  it('returns an instance of the request class and drops unknown properties', async () => {
    const result: unknown = await pipe.transform(
      { name: 'Paku', items: [{ quantity: 2 }], isAdmin: true },
      metadata,
    );

    expect(result).toBeInstanceOf(CreateRequest);
    expect(result).toEqual({ name: 'Paku', items: [{ quantity: 2 }] });
  });

  it('answers 422 with one entry per failing field, nested paths dotted', async () => {
    const failure: unknown = await pipe
      .transform({ name: '', items: [{ quantity: 0 }] }, metadata)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(UnprocessableEntityException);

    const exception = failure as UnprocessableEntityException;
    expect(exception.getStatus()).toBe(422);
    expect(exception.getResponse()).toEqual({
      code: 'validation_error',
      message: 'Validation failed',
      errors: [
        { field: 'name', messages: ['name should not be empty'] },
        {
          field: 'items.0.quantity',
          messages: ['quantity must not be less than 1'],
        },
      ],
    });
  });
});
