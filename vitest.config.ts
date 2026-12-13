import { defineConfig } from 'vitest/config';
import path from 'path';
import { readAppReleaseInfo } from './scripts/appReleaseInfo';

export default defineConfig({
  define: { __APP_RELEASE_INFO__: JSON.stringify(readAppReleaseInfo(__dirname)) },
  test: {
    globals: true,
    environment: 'node',
    // Forks, not worker threads: engine timers (bot fill, turn/phase timeouts)
    // keep firing after a test file finishes and log to console. In the
    // threads pool that late log goes through RPC (onUserConsoleLog) and
    // intermittently throws EnvironmentTeardownError after teardown — zero
    // test failures, exit 1, deploy gate blocked (CI 49135995368,
    // 49138211697). Child processes pipe stdout, so a late log is harmless.
    pool: 'forks',
    include: ['tests/**/*.test.ts'],
  },
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'shared'),
      // Must come after '@shared': bare '@' prefix-matches too.
      '@': path.resolve(__dirname, 'client/src'),
    },
  },
});
