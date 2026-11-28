/// <reference types="vite/client" />

/** The version in package.json, set at build time. */
declare const __APP_VERSION__: string;

/** False when the build has the placeholder updater public key (see scripts/lib/updater.mjs). */
declare const __UPDATE_KEY_IN_PLACE__: boolean;
