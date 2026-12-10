import { describe, expect, it } from 'vitest';
import { csvCell, idNumber, jakartaDateTime, toExcelCsv } from './csv.js';

describe('csvCell', () => {
  it('quotes text and doubles inner quotes', () => {
    expect(csvCell('Ban "Luar"')).toBe('"Ban ""Luar"""');
  });

  it('leaves null and undefined empty', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });

  it.each(['=SUM(A1)', '+1', '-1', '@cmd', '  =x', '\tx', '\rx'])(
    'stops %s from running as a formula',
    (value) => {
      expect(csvCell(value)).toBe(`"'${value}"`);
    },
  );
});

describe('toExcelCsv', () => {
  it('writes BOM, sep line, header and rows with CRLF', () => {
    expect(toExcelCsv(['A', 'B'], [[1, 'x']])).toBe(
      '﻿sep=;\r\n"A";"B"\r\n"1";"x"',
    );
  });
});

describe('formats', () => {
  it('shows Jakarta time', () => {
    expect(jakartaDateTime('2026-12-10T13:44:00Z')).toBe('10 Des 2026, 20.44');
  });

  it('writes Indonesian numbers', () => {
    expect(idNumber(1234567.5)).toBe('1.234.567,5');
  });
});
