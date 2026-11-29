// Settings › About › Licences: the notices the libraries built into the app
// ask to go with every copy of it. The texts are bundled from `licenses/`,
// so the page needs no network.

import sqlcipherText from '../../../licenses/SQLCipher.txt?raw';
import opensslText from '../../../licenses/OpenSSL.txt?raw';
import pitoolkitText from '../../../LICENSE?raw';
import { Card, More, PageHeader } from '../../ui';

/** The libraries whose notices are shown, as listed in `licenses/README.md`. */
export const LICENCES = [
  {
    name: 'PIToolkit desktop',
    what: 'This app.',
    licence: 'MIT License',
    text: pitoolkitText,
  },
  {
    name: 'SQLCipher 4.20.0, which includes SQLite 3.54.1',
    what: 'Stores your records, and protects them when you set a password. SQLite itself is in the public domain.',
    licence: 'BSD 3-clause licence. Copyright (c) 2025, ZETETIC LLC. All rights reserved.',
    text: sqlcipherText,
  },
  {
    name: 'OpenSSL 3.5.9',
    what: 'The encryption code SQLCipher uses.',
    licence: 'Apache License 2.0. Copyright (c) 1998-2026 The OpenSSL Project Authors. All rights reserved.',
    text: opensslText,
  },
] as const;

export function LicencesScreen() {
  return (
    <section className="narrow settings-screen">
      <PageHeader title="Licences" back={{ to: '/settings', label: 'Settings' }} />
      <Card className="settings-licences">
        <p>
          PIToolkit is built with the help of other free software. Most of it, such as Tauri and React, is under the MIT or
          Apache 2.0 licence. These are the parts whose notices must come with the app.
        </p>
        {LICENCES.map((entry) => (
          <section key={entry.name} className="settings-licence" aria-label={entry.name}>
            <h2>{entry.name}</h2>
            <div>
              {entry.what} {entry.licence}
              <More block label={`More: the licence text for ${entry.name}`}>
                <pre className="settings-licence-text">{entry.text}</pre>
              </More>
            </div>
          </section>
        ))}
        <p className="hint">The same texts are in the app's source code, in the licenses folder.</p>
      </Card>
    </section>
  );
}
