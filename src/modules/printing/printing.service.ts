import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/sequelize';
import { QueryTypes, type Transaction } from 'sequelize';
import { Sequelize } from 'sequelize-typescript';
import { type SqlErrorRule, writeAsUser } from '../../common/sqlFunction.js';
import type { AuthUser } from '../auth/auth.contract.js';
import type {
  PrinterRequest,
  PrinterResponse,
  PrintJobRequest,
  PrintJobResponse,
  PrintSetupResponse,
  WorkerConfigRequest,
  WorkerConfigResponse,
} from './printing.contract.js';
import {
  PRINTER_COLUMNS,
  type PrinterRow,
  toPrinter,
  toWorkerConfig,
  type WorkerConfigRow,
} from './printing.entity.js';

/**
 * Jobs waiting at once. A shop prints one receipt at a time; past this the worker is down or stuck,
 * and more jobs would only print in a burst later (or fill the table).
 */
export const MAX_PENDING_JOBS = 50;

const printerNotFound = () =>
  new NotFoundException({
    code: 'printer_not_found',
    message: 'Printer tidak ditemukan',
  });

const PRINTER_ERRORS: SqlErrorRule[] = [
  {
    sqlState: '23505',
    messageIncludes: 'receipt_printers_name_unique',
    toException: () =>
      new ConflictException({
        code: 'printer_name_taken',
        message: 'Nama printer sudah dipakai',
      }),
  },
  // Format checks the request already covers; kept so a mismatch is a 422, not a 500.
  {
    sqlState: '23514',
    messageIncludes: 'receipt_printers_',
    toException: () =>
      new UnprocessableEntityException({
        code: 'validation_error',
        message: 'Data printer tidak valid',
      }),
  },
];

/**
 * Receipt printing, app side (step 7, round 7). The old app wrote these tables directly:
 * `receipt_printers` and `print_worker_config` are owner-only (`is_receipt_printer_admin`), and any
 * signed-in user could read the worker token and insert into `print_queue`. Here the token is only
 * given out for direct printing, and only receipt users queue jobs. The worker's own side is round 8.
 */
@Injectable()
export class PrintingService {
  constructor(@InjectConnection() private readonly sequelize: Sequelize) {}

  /** Default first, then by name. */
  async findPrinters(): Promise<PrinterResponse[]> {
    const rows = await this.sequelize.query<PrinterRow>(
      `select ${PRINTER_COLUMNS} from public.receipt_printers p
        order by p.is_default desc, lower(p.name), p.id`,
      { type: QueryTypes.SELECT },
    );
    return rows.map(toPrinter);
  }

  /** The first active printer becomes the default, as the settings page did. */
  async createPrinter(
    params: PrinterRequest,
    user: AuthUser,
  ): Promise<PrinterResponse> {
    const isActive = params.isActive ?? true;
    return writeAsUser(
      this.sequelize,
      user.id,
      PRINTER_ERRORS,
      async (transaction) => {
        await this.lockPrinters(transaction);
        const [{ n }] = await this.sequelize.query<{ n: number }>(
          'select count(*)::int as n from public.receipt_printers',
          { type: QueryTypes.SELECT, transaction },
        );
        const isDefault = (params.isDefault ?? false) || (n === 0 && isActive);
        assertDefaultIsActive(isDefault, isActive);
        if (isDefault) await this.clearDefault(transaction);

        const [row] = await this.sequelize.query<PrinterRow>(
          `insert into public.receipt_printers as p
             (name, host, port, is_active, is_default, created_by)
           values (:name, :host, :port, :isActive, :isDefault, :userId)
           returning ${PRINTER_COLUMNS}`,
          {
            type: QueryTypes.SELECT,
            transaction,
            replacements: {
              name: params.name,
              host: params.host,
              port: params.port ?? 9100,
              isActive,
              isDefault,
              userId: user.id,
            },
          },
        );
        return toPrinter(row);
      },
    );
  }

  /** Replaces the editable fields. Choosing it as default clears the old default. */
  async updatePrinter(
    printerId: string,
    params: PrinterRequest,
    user: AuthUser,
  ): Promise<PrinterResponse> {
    const isActive = params.isActive ?? true;
    const isDefault = params.isDefault ?? false;
    assertDefaultIsActive(isDefault, isActive);
    return writeAsUser(
      this.sequelize,
      user.id,
      PRINTER_ERRORS,
      async (transaction) => {
        await this.lockPrinters(transaction);
        if (isDefault) await this.clearDefault(transaction, printerId);
        const [row] = await this.sequelize.query<PrinterRow>(
          `update public.receipt_printers as p
              set name = :name, host = :host, port = :port, is_active = :isActive,
                  is_default = :isDefault, updated_at = now()
            where p.id = :printerId
           returning ${PRINTER_COLUMNS}`,
          {
            type: QueryTypes.SELECT,
            transaction,
            replacements: {
              printerId,
              name: params.name,
              host: params.host,
              port: params.port ?? 9100,
              isActive,
              isDefault,
            },
          },
        );
        if (!row) throw printerNotFound();
        return toPrinter(row);
      },
    );
  }

  /** Queued jobs keep the printer's name as text, so nothing else points at the row. */
  async deletePrinter(printerId: string, user: AuthUser): Promise<void> {
    await writeAsUser(
      this.sequelize,
      user.id,
      PRINTER_ERRORS,
      async (transaction) => {
        const deleted = await this.sequelize.query(
          'delete from public.receipt_printers where id = :printerId returning id',
          { type: QueryTypes.SELECT, transaction, replacements: { printerId } },
        );
        if (deleted.length === 0) throw printerNotFound();
      },
    );
  }

  async workerConfig(): Promise<WorkerConfigResponse> {
    return toWorkerConfig(await this.readWorkerConfig());
  }

  /**
   * Creates the single row if the database has none yet. A field left out keeps its value (so
   * switching the queue never wipes the token); an empty one clears it.
   */
  async saveWorkerConfig(
    params: WorkerConfigRequest,
    user: AuthUser,
  ): Promise<WorkerConfigResponse> {
    const workerUrl =
      params.workerUrl === undefined || params.workerUrl === null
        ? params.workerUrl
        : workerOrigin(params.workerUrl);
    return writeAsUser(this.sequelize, user.id, [], async (transaction) => {
      const [row] = await this.sequelize.query<WorkerConfigRow>(
        `insert into public.print_worker_config as c
           (id, worker_url, worker_token, queue_enabled, updated_at)
         values (true, :workerUrl, :workerToken, :queueEnabled, now())
         on conflict (id) do update
           set worker_url = case when :setUrl then excluded.worker_url else c.worker_url end,
               worker_token = case when :setToken then excluded.worker_token else c.worker_token end,
               queue_enabled = excluded.queue_enabled, updated_at = now()
         returning worker_url, worker_token, queue_enabled, updated_at`,
        {
          type: QueryTypes.SELECT,
          transaction,
          replacements: {
            workerUrl: workerUrl ?? null,
            workerToken: params.workerToken ?? null,
            setUrl: params.workerUrl !== undefined,
            setToken: params.workerToken !== undefined,
            queueEnabled: params.queueEnabled,
          },
        },
      );
      return toWorkerConfig(row);
    });
  }

  /** The queue wins when it is on; otherwise direct printing needs a worker address. */
  async setup(): Promise<PrintSetupResponse> {
    const config = toWorkerConfig(await this.readWorkerConfig());
    if (config.queueEnabled) {
      return { mode: 'queue', workerUrl: null, workerToken: null };
    }
    if (config.workerUrl) {
      return {
        mode: 'direct',
        workerUrl: config.workerUrl,
        workerToken: config.workerToken,
      };
    }
    return { mode: 'off', workerUrl: null, workerToken: null };
  }

  /** Only while the queue is on, and only a raster the worker can print. */
  async queueJob(
    params: PrintJobRequest,
    user: AuthUser,
  ): Promise<PrintJobResponse> {
    const raster = params.receipt.raster;
    if (
      raster &&
      Buffer.from(raster.data, 'base64').length !==
        Math.ceil(raster.width / 8) * raster.height
    ) {
      throw new UnprocessableEntityException({
        code: 'validation_error',
        message: 'Ukuran gambar nota tidak sesuai',
      });
    }
    return writeAsUser(this.sequelize, user.id, [], async (transaction) => {
      const [config] = await this.sequelize.query<{ queue_enabled: boolean }>(
        'select queue_enabled from public.print_worker_config where id',
        { type: QueryTypes.SELECT, transaction },
      );
      if (!config?.queue_enabled) {
        throw new ConflictException({
          code: 'print_queue_disabled',
          message: 'Antrean printer tidak aktif',
        });
      }
      // One request at a time past this point, so the cap below holds.
      await this.sequelize.query(
        "select pg_advisory_xact_lock(hashtextextended('print-queue', 0))",
        { type: QueryTypes.SELECT, transaction },
      );
      const [{ pending }] = await this.sequelize.query<{ pending: number }>(
        "select count(*)::int as pending from public.print_queue where status = 'pending'",
        { type: QueryTypes.SELECT, transaction },
      );
      if (pending >= MAX_PENDING_JOBS) {
        throw new ConflictException({
          code: 'print_queue_full',
          message:
            'Antrean printer penuh. Periksa worker printer di komputer toko, lalu coba lagi',
        });
      }
      const [row] = await this.sequelize.query<{
        id: string;
        status: string;
        created_at: Date;
      }>(
        `insert into public.print_queue (printer, receipt, status)
         values (:printer, cast(:receipt as jsonb), 'pending')
         returning id, status, created_at`,
        {
          type: QueryTypes.SELECT,
          transaction,
          replacements: {
            printer: params.printer ?? 'main',
            receipt: JSON.stringify(params.receipt),
          },
        },
      );
      return { id: row.id, status: row.status, createdAt: row.created_at };
    });
  }

  private async readWorkerConfig(): Promise<WorkerConfigRow | undefined> {
    const [row] = await this.sequelize.query<WorkerConfigRow>(
      'select worker_url, worker_token, queue_enabled, updated_at from public.print_worker_config where id',
      { type: QueryTypes.SELECT },
    );
    return row;
  }

  /** Printer writes wait for each other, so two "make default" requests can't collide. */
  private async lockPrinters(transaction: Transaction): Promise<void> {
    await this.sequelize.query(
      "select pg_advisory_xact_lock(hashtextextended('receipt-printers', 0))",
      { type: QueryTypes.SELECT, transaction },
    );
  }

  private async clearDefault(
    transaction: Transaction,
    exceptId?: string,
  ): Promise<void> {
    await this.sequelize.query(
      `update public.receipt_printers set is_default = false, updated_at = now()
        where is_default and id is distinct from cast(:exceptId as uuid)`,
      {
        type: QueryTypes.UPDATE,
        transaction,
        replacements: { exceptId: exceptId ?? null },
      },
    );
  }
}

/**
 * The worker address as `scheme://host[:port]`: the browser sends the token there, so a login, path,
 * query or fragment is refused rather than kept.
 */
function workerOrigin(value: string): string {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== '/' && url.pathname !== '')
  ) {
    throw new UnprocessableEntityException({
      code: 'validation_error',
      message: 'Alamat worker hanya boleh berisi http(s)://host:port',
    });
  }
  return url.origin;
}

function assertDefaultIsActive(isDefault: boolean, isActive: boolean): void {
  if (isDefault && !isActive) {
    throw new UnprocessableEntityException({
      code: 'default_printer_inactive',
      message: 'Printer utama harus aktif',
    });
  }
}
