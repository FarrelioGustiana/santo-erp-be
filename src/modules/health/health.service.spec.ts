import { Test } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/sequelize';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';

describe('Health', () => {
  const query = vi.fn();
  let service: HealthService;
  let controller: HealthController;

  beforeEach(async () => {
    query.mockReset();

    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        HealthService,
        { provide: getConnectionToken(), useValue: { query } },
      ],
    }).compile();

    service = moduleRef.get(HealthService);
    controller = moduleRef.get(HealthController);
  });

  it('reports ok with database details when the query succeeds', async () => {
    query.mockResolvedValue([{ database: 'santo_erp', server_version: '17.6' }]);

    const result = await service.check();

    expect(result.status).toBe('ok');
    expect(result.database).toMatchObject({
      status: 'up',
      database: 'santo_erp',
      serverVersion: '17.6',
    });
  });

  it('reports error and the reason when the query fails', async () => {
    query.mockRejectedValue(new Error('connection refused'));

    const result = await service.check();

    expect(result.status).toBe('error');
    expect(result.database).toEqual({
      status: 'down',
      error: 'connection refused',
    });
  });

  it('answers 503 from the controller when the database is down', async () => {
    query.mockRejectedValue(new Error('connection refused'));

    await expect(controller.check()).rejects.toMatchObject({ status: 503 });
  });
});
