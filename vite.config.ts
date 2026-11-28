import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

import packageJson from './package.json' with { type: 'json' };
import { isPlaceholderKey, readUpdaterConfig } from './scripts/lib/updater.mjs';

// Modes:
// - `npm run dev`: the screens in a browser, with an in-memory database.
//   The desktop shell expects port 1420 (src-tauri/tauri.conf.json); pass
//   `-- --port <n>` to use another. The port is never silently changed.
// - `npm run build`: the desktop build. The preview database is left out.
// - `npm run build:preview`: a browser build with the preview database, in dist-preview/.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
    // False while tauri.conf.json has the placeholder updater key: such a
    // build can find an update but can never install one.
    __UPDATE_KEY_IN_PLACE__: JSON.stringify(!isPlaceholderKey(readUpdaterConfig(fileURLToPath(new URL('.', import.meta.url)))?.pubkey)),
  },
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**', '**/crates/**'] },
  },
  build: {
    target: 'es2022',
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
  },
});
