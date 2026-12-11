import {
  isOwnImageKey,
  legacyPath,
  newImageKey,
  storageKey,
} from './productImages.entity.js';

const userId = '0b7c2a5e-1f3d-4c8b-9a6e-2d4f6a8c0e1b';
const file = '5f1e3c7a-9b2d-4e6f-8a0c-1b3d5f7a9c2e.jpg';

describe('storageKey', () => {
  it('maps a path from the old Supabase bucket to its R2 copy', () => {
    expect(storageKey(`${userId}/display/${file}`)).toBe(
      `${userId}/r2/display/${file}`,
    );
    expect(storageKey(`${userId}/original/${file}`)).toBe(
      `${userId}/r2/original/${file}`,
    );
  });

  it('leaves new R2 paths and anything unexpected unchanged', () => {
    for (const path of [
      `${userId}/r2/display/${file}`,
      `${userId}/thumbs/${file}`,
      `not-a-user/display/${file}`,
      `${userId}/display/a/${file}`,
    ]) {
      expect(storageKey(path)).toBe(path);
    }
  });
});

describe('newImageKey / isOwnImageKey', () => {
  it('makes a key in the user folder that is recognised as theirs, of that kind', () => {
    const key = newImageKey(userId.toUpperCase(), 'display');
    expect(key).toMatch(
      new RegExp(`^${userId}/r2/display/[0-9a-f-]{36}\\.jpg$`),
    );
    expect(isOwnImageKey(userId, 'display', key)).toBe(true);
    expect(isOwnImageKey(userId, 'original', key)).toBe(false);
    expect(
      isOwnImageKey('11111111-1111-4111-8111-111111111111', 'display', key),
    ).toBe(false);
  });

  it('refuses old-layout, traversal and look-alike paths', () => {
    for (const path of [
      `${userId}/display/${file}`,
      `${userId}/r2/display/../${file}`,
      `${userId}/r2/display/${file}.png`,
      `${userId}/r2/display/${file}/x.jpg`,
      `x${userId}/r2/display/${file}`,
    ]) {
      expect(isOwnImageKey(userId, 'display', path)).toBe(false);
    }
  });
});

describe('legacyPath', () => {
  it('is the inverse of storageKey for r2 keys, and null otherwise', () => {
    const old = `${userId}/display/${file}`;
    expect(legacyPath(storageKey(old))).toBe(old);
    expect(legacyPath(old)).toBeNull();
    expect(legacyPath(`${userId}/r2/thumbs/${file}`)).toBeNull();
  });
});
