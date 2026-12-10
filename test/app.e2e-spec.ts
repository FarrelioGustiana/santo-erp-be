import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';

// Boots the whole AppModule, so it needs the database from `.env` to be reachable.
describe('App (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('wraps a success in { code, message, payload }', async () => {
    const response = await request(app.getHttpServer())
      .get('/health')
      .expect(200);

    expect(response.body).toMatchObject({ code: 'success', message: '' });
    expect(response.body.payload).toBeDefined();
  });

  it('answers an unknown route with the error envelope', async () => {
    const response = await request(app.getHttpServer())
      .get('/no-such-route')
      .expect(404);

    expect(response.body).toMatchObject({ code: 'not_found', errors: [] });
    expect(typeof response.body.message).toBe('string');
  });

  it('reports the database on /health', async () => {
    const response = await request(app.getHttpServer())
      .get('/health')
      .expect(200);

    expect(response.body.code).toBe('success');
    expect(response.body.payload).toMatchObject({
      status: 'ok',
      database: { status: 'up' },
    });
  });
});
