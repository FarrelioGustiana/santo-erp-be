import { applyDecorators, Type } from '@nestjs/common';
import { ApiExtraModels, ApiOkResponse, getSchemaPath } from '@nestjs/swagger';
import { BaseResponse, PaginationResponse } from './common.contract.js';

/**
 * Like `ApiOkEnvelope`, for list endpoints: `payload` is `{ count, prev, next, results: model[] }`.
 */
export function ApiOkPageEnvelope(
  model: Type<unknown>,
  options: { description?: string } = {},
): MethodDecorator {
  return applyDecorators(
    ApiExtraModels(BaseResponse, PaginationResponse, model),
    ApiOkResponse({
      description: options.description,
      schema: {
        allOf: [
          { $ref: getSchemaPath(BaseResponse) },
          {
            properties: {
              payload: {
                allOf: [
                  { $ref: getSchemaPath(PaginationResponse) },
                  {
                    properties: {
                      results: {
                        type: 'array',
                        items: { $ref: getSchemaPath(model) },
                      },
                    },
                  },
                ],
              },
            },
          },
        ],
      },
    }),
  );
}

type EnvelopeOptions = { description?: string; isArray?: boolean };

/**
 * Documents a 200 response as the success envelope with `payload` typed as
 * `model`, so Swagger shows the body the client really receives:
 * `{ code, message, payload: <model> }`.
 *
 * Use it instead of `@ApiOkResponse({ type: XxxResponse })`.
 */
export function ApiOkEnvelope(
  model: Type<unknown>,
  options: EnvelopeOptions = {},
): MethodDecorator {
  const payload = options.isArray
    ? { type: 'array', items: { $ref: getSchemaPath(model) } }
    : { $ref: getSchemaPath(model) };

  return applyDecorators(
    ApiExtraModels(BaseResponse, model),
    ApiOkResponse({
      description: options.description,
      schema: {
        allOf: [
          { $ref: getSchemaPath(BaseResponse) },
          { properties: { payload } },
        ],
      },
    }),
  );
}
