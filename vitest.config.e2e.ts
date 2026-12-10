import { randomBytes } from 'node:crypto';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Stops the run unless DB_HOST is local: the tests write (and then remove) rows.
    setupFiles: ['./test/localDatabaseOnly.ts'],
    // A throwaway signing key per run, so the tests never depend on (or see) the real one in .env.
    env: { JWT_SECRET: randomBytes(48).toString('base64') },
    // The specs share one database; run the files one after another.
    fileParallelism: false,
  },
});
