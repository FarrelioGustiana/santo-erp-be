import type {
  PrinterResponse,
  WorkerConfigResponse,
} from './printing.contract.js';

export const PRINTER_COLUMNS = `p.id, p.name, p.host, p.port, p.is_active, p.is_default, p.mac_address,
  p.last_seen_at, p.updated_at`;

export type PrinterRow = {
  id: string;
  name: string;
  host: string;
  port: number;
  is_active: boolean;
  is_default: boolean;
  mac_address: string | null;
  last_seen_at: Date | null;
  updated_at: Date;
};

export const toPrinter = (row: PrinterRow): PrinterResponse => ({
  id: row.id,
  name: row.name,
  host: row.host,
  port: row.port,
  isActive: row.is_active,
  isDefault: row.is_default,
  macAddress: row.mac_address,
  lastSeenAt: row.last_seen_at,
  updatedAt: row.updated_at,
});

/** The single `print_worker_config` row (`id = true`). */
export type WorkerConfigRow = {
  worker_url: string | null;
  worker_token: string | null;
  queue_enabled: boolean;
  updated_at: Date | null;
};

export const toWorkerConfig = (
  row: WorkerConfigRow | undefined,
): WorkerConfigResponse => ({
  workerUrl: row?.worker_url ?? null,
  workerToken: row?.worker_token ?? null,
  queueEnabled: row?.queue_enabled ?? false,
  updatedAt: row?.updated_at ?? null,
});
