/**
 * CSV that Excel opens correctly, as the old app's `lib/exportCsv.js` wrote it: a UTF-8 BOM, a
 * `sep=;` line (Indonesian Excel uses `;`), every cell quoted, CRLF line ends.
 */

/**
 * Quotes one cell. Text that starts with `=`, `+`, `-` or `@` (after any spaces), a tab or a carriage
 * return gets a leading `'` so Excel shows it instead of running it as a formula (CSV injection,
 * OWASP's list).
 */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  const safe = /^(\s*[=+@-]|[\t\r])/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function toExcelCsv(
  headers: string[],
  rows: (string | number | null | undefined)[][],
): string {
  const lines = [
    'sep=;',
    headers.map(csvCell).join(';'),
    ...rows.map((row) => row.map(csvCell).join(';')),
  ];
  return `﻿${lines.join('\r\n')}`;
}

const JAKARTA_DATE_TIME = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** `10 Des 2026, 20.44`, the date format the old exports used. */
export function jakartaDateTime(value: Date | string): string {
  return JAKARTA_DATE_TIME.format(new Date(value));
}

/** `1.234.567,5`: rupiah amounts as the old exports wrote them. */
export function idNumber(value: number): string {
  return value.toLocaleString('id-ID');
}
