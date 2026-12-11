import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { AuthUser } from '../auth/auth.contract.js';
import { IMAGE_MAX_BYTES } from './productImages.entity.js';

export abstract class ProductImagesApiContract {
  abstract createUploads(
    params: ProductImageUploadRequest,
    user: AuthUser,
  ): Promise<ProductImageUploadResponse>;
  abstract discard(
    params: ProductImageDiscardRequest,
    user: AuthUser,
  ): Promise<ProductImageDiscardResponse>;
}

/** The exact byte sizes of the two JPEGs the browser made; each link accepts only that size. */
export class ProductImageUploadRequest {
  @ApiProperty({
    example: 182_344,
    minimum: 1,
    maximum: IMAGE_MAX_BYTES.display,
  })
  @IsInt()
  @Min(1)
  @Max(IMAGE_MAX_BYTES.display)
  readonly displaySize: number;

  @ApiProperty({
    example: 604_112,
    minimum: 1,
    maximum: IMAGE_MAX_BYTES.original,
  })
  @IsInt()
  @Min(1)
  @Max(IMAGE_MAX_BYTES.original)
  readonly originalSize: number;
}

export class ProductImageUploadLink {
  @ApiProperty({
    example: '0b7c…/r2/display/5f1e….jpg',
    description:
      'Send this as `imagePath` / `originalImagePath` once the upload succeeded.',
  })
  readonly path: string;

  @ApiProperty({
    description: 'Send the file here with `PUT` and the headers below.',
  })
  readonly url: string;

  @ApiProperty({ example: 'PUT' })
  readonly method: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    example: { 'Content-Type': 'image/jpeg' },
  })
  readonly headers: Record<string, string>;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly expiresAt: Date;
}

export class ProductImageUploadResponse {
  @ApiProperty({ type: ProductImageUploadLink })
  readonly display: ProductImageUploadLink;

  @ApiProperty({ type: ProductImageUploadLink })
  readonly original: ProductImageUploadLink;
}

/**
 * Uploads that were not saved on a product (the save failed or was cancelled). Only the
 * caller's own new uploads that no product uses are removed; anything else is skipped.
 */
export class ProductImageDiscardRequest {
  @ApiProperty({ type: [String], minItems: 1, maxItems: 2 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  readonly paths: string[];
}

export class ProductImageDiscardResponse {
  @ApiProperty({ example: 2, description: 'How many files were removed.' })
  readonly removed: number;
}
