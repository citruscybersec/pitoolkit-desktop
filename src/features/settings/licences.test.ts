import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { LICENCES } from './LicencesScreen';
import { feature } from './index';

const root = resolve(__dirname, '../../..');
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');

describe('the Licences page', () => {
  it('bundles every licence text whole, as the licences require', () => {
    expect(LICENCES.map((entry) => entry.text)).toEqual([read('LICENSE'), read('licenses/SQLCipher.txt'), read('licenses/OpenSSL.txt')]);
  });

  it('names the versions listed in licenses/README.md, so the two are changed together', () => {
    const table = read('licenses/README.md');
    for (const version of ['SQLCipher 4.5.7', 'SQLite 3.45.3', 'OpenSSL 3.6.3']) {
      expect(table).toContain(version);
      expect(LICENCES.map((entry) => entry.name).join(' ')).toContain(version);
    }
    expect(LICENCES[1].licence).toContain('Copyright (c) 2008-2020 Zetetic LLC. All rights reserved.');
    expect(LICENCES[2].licence).toContain('Copyright 1999-2025 The OpenSSL Project Authors. All Rights Reserved.');
  });

  it('has its own place under Settings', () => {
    expect(feature.routes?.map((route) => route.path)).toContain('/settings/licences');
  });
});
