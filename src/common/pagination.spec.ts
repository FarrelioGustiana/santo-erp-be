import { escapeLike, paginate, searchTokens } from './pagination.js';

describe('paginate', () => {
  it('has no prev on the first page and a next while rows remain', () => {
    expect(paginate(120, 50, 0)).toEqual({ count: 120, prev: null, next: 50 });
  });

  it('has both neighbours in the middle', () => {
    expect(paginate(120, 50, 50)).toEqual({ count: 120, prev: 0, next: 100 });
  });

  it('has no next on the last page, including an exactly full one', () => {
    expect(paginate(120, 50, 100)).toEqual({
      count: 120,
      prev: 50,
      next: null,
    });
    expect(paginate(100, 50, 50)).toEqual({ count: 100, prev: 0, next: null });
  });

  it('never points prev below zero for an odd offset', () => {
    expect(paginate(120, 50, 20)).toEqual({ count: 120, prev: 0, next: 70 });
  });

  it('has no neighbours when nothing matches', () => {
    expect(paginate(0, 25, 0)).toEqual({ count: 0, prev: null, next: null });
  });
});

describe('escapeLike', () => {
  it('escapes LIKE wildcards and the escape character', () => {
    expect(escapeLike('50%_off\\x')).toBe('50\\%\\_off\\\\x');
  });
});

describe('searchTokens', () => {
  it('splits on whitespace, drops duplicates and empty input', () => {
    expect(searchTokens('  rem   depan rem ')).toEqual(['rem', 'depan']);
    expect(searchTokens(undefined)).toEqual([]);
    expect(searchTokens('   ')).toEqual([]);
  });

  it('caps the number and the length of words', () => {
    const many = Array.from({ length: 12 }, (_, i) => `w${i}`).join(' ');
    expect(searchTokens(many)).toHaveLength(8);
    expect(searchTokens('x'.repeat(60))).toEqual(['x'.repeat(48)]);
  });
});
