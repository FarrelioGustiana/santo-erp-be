import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { getConnectionToken } from '@nestjs/sequelize';
import { ThrottlerGuard } from '@nestjs/throttler';
import { QueryTypes } from 'sequelize';
import type { Sequelize } from 'sequelize-typescript';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { applyBodyLimits } from '../src/config/http.config.js';
import { PERMISSION } from '../src/modules/auth/permission.constant.js';
import { createEmployee, removeTestUsers, type TestUser } from './testUsers.js';

type WorkerConfig = {
  worker_url: string | null;
  worker_token: string | null;
  queue_enabled: boolean;
  updated_at: Date;
};

// Printers, worker settings and the print queue. Printers and jobs are the test's own (names start
// with `e2e-<tag>`, job ids are collected). Two shared things change on the way, so both are saved
// first and put back in afterAll: the single print_worker_config row, and which real printer is the
// default (making a test printer the default clears it).
describe('Printing (e2e)', { timeout: 30_000 }, () => {
  let app: NestExpressApplication;
  let sequelize: Sequelize;
  const users: TestUser[] = [];
  const jobIds: string[] = [];
  let owner: TestUser;
  let cashier: TestUser;
  let stranger: TestUser;
  const tag = `e2e-${randomUUID().slice(0, 8)}`;
  let savedConfig: WorkerConfig | undefined;
  let savedDefaults: { id: string; updated_at: Date }[] = [];

  const call = (
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    token?: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())[method](path);
    if (token) req.set('Authorization', `Bearer ${token}`);
    return body ? req.send(body) : req;
  };
  const select = <T extends object>(sql: string, replacements = {}) =>
    sequelize.query<T>(sql, { type: QueryTypes.SELECT, replacements });

  /** A receipt as SalesReceipt.jsx sends it, with a blank raster of the right size. */
  const receipt = (width = 576, height = 2000) => ({
    copy: 'customer',
    receiptNumber: 1234,
    date: '11/12/2026 10.00',
    customerName: null,
    items: [{ productName: 'Barang e2e', quantity: 2, unitPrice: 15000 }],
    total: 30000,
    paymentMethod: 'Cash',
    cashReceived: 50000,
    changeAmount: 20000,
    raster: {
      width,
      height,
      data: Buffer.alloc(Math.ceil(width / 8) * height).toString('base64'),
    },
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    applyBodyLimits(app);
    await app.init();
    sequelize = app.get<Sequelize>(getConnectionToken());

    [savedConfig] = await select<WorkerConfig>(
      'select worker_url, worker_token, queue_enabled, updated_at from public.print_worker_config where id',
    );
    savedDefaults = await select<{ id: string; updated_at: Date }>(
      'select id, updated_at from public.receipt_printers where is_default',
    );

    owner = await createEmployee(app, sequelize, [], 'owner');
    users.push(owner);
    cashier = await createEmployee(app, sequelize, [PERMISSION.SALES_CREATE]);
    users.push(cashier);
    stranger = await createEmployee(app, sequelize, [PERMISSION.PRODUCTS_VIEW]);
    users.push(stranger);
  }, 30_000);

  afterAll(async () => {
    try {
      if (sequelize) {
        if (jobIds.length > 0) {
          await sequelize.query(
            'delete from public.print_queue where id in (:ids)',
            {
              replacements: { ids: jobIds },
            },
          );
        }
        await sequelize.query(
          'delete from public.receipt_printers where name like :pattern',
          { replacements: { pattern: `${tag}%` } },
        );
        for (const row of savedDefaults) {
          await sequelize.query(
            'update public.receipt_printers set is_default = true, updated_at = :updatedAt where id = :id',
            { replacements: { id: row.id, updatedAt: row.updated_at } },
          );
        }
        if (savedConfig) {
          await sequelize.query(
            `update public.print_worker_config
                set worker_url = :url, worker_token = :token, queue_enabled = :queue, updated_at = :updatedAt
              where id`,
            {
              replacements: {
                url: savedConfig.worker_url,
                token: savedConfig.worker_token,
                queue: savedConfig.queue_enabled,
                updatedAt: savedConfig.updated_at,
              },
            },
          );
        } else {
          await sequelize.query('delete from public.print_worker_config');
        }
      }
    } finally {
      if (sequelize) await removeTestUsers(sequelize, users);
      await app?.close();
    }
  });

  it('keeps printer settings to the owner', async () => {
    await call('get', '/printing/printers').expect(401);
    await call('get', '/printing/printers', cashier.token).expect(403);
    await call('get', '/printing/worker-config', cashier.token).expect(403);
    await call('put', '/printing/worker-config', cashier.token, {
      queueEnabled: true,
    }).expect(403);
    await call('post', '/printing/printers', cashier.token, {
      name: `${tag} x`,
      host: '10.0.0.1',
    }).expect(403);
    await call('get', '/printing/setup', stranger.token).expect(403);
    await call('post', '/printing/jobs', stranger.token, {
      receipt: receipt(),
    }).expect(403);
  });

  it('adds, edits and removes printers with one default', async () => {
    const main = (
      await call('post', '/printing/printers', owner.token, {
        name: `  ${tag} Kasir `,
        host: ' 192.168.1.50 ',
        isDefault: true,
      }).expect(201)
    ).body.payload;
    expect(main).toMatchObject({
      name: `${tag} Kasir`,
      host: '192.168.1.50',
      port: 9100,
      isActive: true,
      isDefault: true,
    });
    // The real default (if any) was cleared: only one default at a time.
    const defaults = await select<{ id: string }>(
      'select id from public.receipt_printers where is_default',
    );
    expect(defaults.map((row) => row.id)).toEqual([main.id]);

    const spare = (
      await call('post', '/printing/printers', owner.token, {
        name: `${tag} Gudang`,
        host: '192.168.1.51',
        port: 9101,
      }).expect(201)
    ).body.payload;
    expect(spare.isDefault).toBe(false);

    const taken = await call('post', '/printing/printers', owner.token, {
      name: `${tag.toUpperCase()} KASIR`,
      host: '192.168.1.52',
    }).expect(409);
    expect(taken.body.code).toBe('printer_name_taken');
    const inactive = await call('post', '/printing/printers', owner.token, {
      name: `${tag} Mati`,
      host: '192.168.1.53',
      isActive: false,
      isDefault: true,
    }).expect(422);
    expect(inactive.body.code).toBe('default_printer_inactive');
    await call('post', '/printing/printers', owner.token, {
      name: `${tag} y`,
      host: '192.168.1.54',
      port: 70000,
    }).expect(422);
    await call('post', '/printing/printers', owner.token, {
      name: `${tag} y`,
      host: '192.168.1.54; x',
    }).expect(422);

    const moved = (
      await call('put', `/printing/printers/${spare.id}`, owner.token, {
        name: `${tag} Gudang`,
        host: '192.168.1.51',
        port: 9101,
        isDefault: true,
      }).expect(200)
    ).body.payload;
    expect(moved.isDefault).toBe(true);
    const list = (
      await call('get', '/printing/printers', owner.token).expect(200)
    ).body.payload as { id: string; isDefault: boolean }[];
    expect(list[0].id).toBe(spare.id);
    expect(list.find((row) => row.id === main.id)?.isDefault).toBe(false);

    await call('put', `/printing/printers/${randomUUID()}`, owner.token, {
      name: `${tag} z`,
      host: '192.168.1.55',
    }).expect(404);
    await call('delete', `/printing/printers/${main.id}`, owner.token).expect(
      200,
    );
    await call('delete', `/printing/printers/${main.id}`, owner.token).expect(
      404,
    );
  });

  it('tells receipt users how to print, and gives the token only for direct printing', async () => {
    const direct = (
      await call('put', '/printing/worker-config', owner.token, {
        workerUrl: ' http://192.168.1.10:17890/ ',
        workerToken: 'e2e-token',
        queueEnabled: false,
      }).expect(200)
    ).body.payload;
    expect(direct).toMatchObject({
      workerUrl: 'http://192.168.1.10:17890',
      workerToken: 'e2e-token',
      queueEnabled: false,
    });
    expect(
      (await call('get', '/printing/setup', cashier.token).expect(200)).body
        .payload,
    ).toEqual({
      mode: 'direct',
      workerUrl: 'http://192.168.1.10:17890',
      workerToken: 'e2e-token',
    });

    await call('put', '/printing/worker-config', owner.token, {
      workerUrl: 'http://192.168.1.10:17890',
      workerToken: 'e2e-token',
      queueEnabled: true,
    }).expect(200);
    expect(
      (await call('get', '/printing/setup', cashier.token).expect(200)).body
        .payload,
    ).toEqual({ mode: 'queue', workerUrl: null, workerToken: null });

    // Fields left out keep their value: switching the queue never wipes the address or token.
    const kept = (
      await call('put', '/printing/worker-config', owner.token, {
        queueEnabled: false,
      }).expect(200)
    ).body.payload;
    expect(kept).toMatchObject({
      workerUrl: 'http://192.168.1.10:17890',
      workerToken: 'e2e-token',
    });

    const cleared = (
      await call('put', '/printing/worker-config', owner.token, {
        workerUrl: '',
        workerToken: '',
        queueEnabled: false,
      }).expect(200)
    ).body.payload;
    expect(cleared).toMatchObject({ workerUrl: null, workerToken: null });
    expect(
      (await call('get', '/printing/setup', cashier.token).expect(200)).body
        .payload.mode,
    ).toBe('off');

    await call('put', '/printing/worker-config', owner.token, {
      workerUrl: 'not a url',
      queueEnabled: false,
    }).expect(422);
    // Only scheme://host:port: the browser sends the token there.
    for (const workerUrl of [
      'http://192.168.1.10:17890/print',
      'http://user:pass@192.168.1.10:17890',
      'http://192.168.1.10:17890?x=1',
    ]) {
      await call('put', '/printing/worker-config', owner.token, {
        workerUrl,
        queueEnabled: false,
      }).expect(422);
    }
    // The 1 MB body limit is for print jobs only; other routes keep 100 KB.
    await call('put', '/printing/worker-config', owner.token, {
      workerToken: 'x'.repeat(200_000),
      queueEnabled: false,
    }).expect(413);
  });

  it('queues receipts only while the queue is on, and only printable ones', async () => {
    const off = await call('post', '/printing/jobs', cashier.token, {
      receipt: receipt(),
    }).expect(409);
    expect(off.body.code).toBe('print_queue_disabled');

    await call('put', '/printing/worker-config', owner.token, {
      queueEnabled: true,
    }).expect(200);

    // A full-width 2000-row picture is ~190 KB of base64: past Express's default limit.
    const job = (
      await call('post', '/printing/jobs', cashier.token, {
        receipt: receipt(),
      }).expect(201)
    ).body.payload;
    jobIds.push(job.id);
    expect(job.status).toBe('pending');
    const [stored] = await select<{
      printer: string;
      width: number;
      receipt_number: string;
    }>(
      `select printer, (receipt->'raster'->>'width')::int as width,
              receipt->>'receiptNumber' as receipt_number
         from public.print_queue where id = :id`,
      { id: job.id },
    );
    expect(stored).toEqual({
      printer: 'main',
      width: 576,
      receipt_number: '1234',
    });
    // Gone at once, so a worker polling this database never picks it up.
    await sequelize.query('delete from public.print_queue where id = :id', {
      replacements: { id: job.id },
    });

    // Printer command bytes in the text, and \u0000 (which jsonb refuses), are 422s.
    await call('post', '/printing/jobs', cashier.token, {
      receipt: {
        ...receipt(),
        items: [{ productName: 'x\u001bp\u0000', quantity: 1, unitPrice: 1 }],
      },
    }).expect(422);
    await call('post', '/printing/jobs', cashier.token, {
      receipt: { ...receipt(), customerName: 'a\u0000b' },
    }).expect(422);
    await call('post', '/printing/jobs', cashier.token, {
      receipt: {
        ...receipt(),
        items: [{ productName: 'x', quantity: 10_000_000, unitPrice: 1 }],
      },
    }).expect(422);

    // At most 50 waiting jobs. Fill the queue with the test's own rows, then remove them.
    const fillerPrinter = `${tag}-filler`;
    try {
      await sequelize.query(
        `insert into public.print_queue (printer, receipt, status)
         select :printer, '{}'::jsonb, 'pending' from generate_series(1, 50)`,
        { replacements: { printer: fillerPrinter } },
      );
      const full = await call('post', '/printing/jobs', cashier.token, {
        receipt: receipt(8, 1),
      }).expect(409);
      expect(full.body.code).toBe('print_queue_full');
    } finally {
      await sequelize.query('delete from public.print_queue where printer = :printer', {
        replacements: { printer: fillerPrinter },
      });
    }

    const wrongSize = receipt();
    wrongSize.raster.height = 1999;
    await call('post', '/printing/jobs', cashier.token, {
      receipt: wrongSize,
    }).expect(422);
    await call('post', '/printing/jobs', cashier.token, {
      receipt: { ...receipt(), items: [] },
    }).expect(422);
    await call('post', '/printing/jobs', cashier.token, {
      receipt: receipt(577, 10),
    }).expect(422);
    await call('post', '/printing/jobs', cashier.token, {
      receipt: {
        ...receipt(),
        items: [{ productName: 'x', quantity: 0, unitPrice: 1 }],
      },
    }).expect(422);
  });
});
