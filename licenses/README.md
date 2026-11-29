# Licences of the libraries built into PIToolkit

PIToolkit itself is MIT licensed ([LICENSE](../LICENSE)). The installed app
also contains code from other projects. Most of it (Tauri, React and the Rust
and JavaScript libraries they use) is under the MIT or Apache 2.0 licence.
Two of them, which encrypt the records, ask for their notices to go with
every copy of the app, and their texts are here:

| Library | What it does in PIToolkit | Licence | Text |
| --- | --- | --- | --- |
| SQLCipher 4.20.0 (Zetetic LLC), which includes SQLite 3.54.1 | Stores the records, encrypted when encryption is on | BSD 3-clause; SQLite itself is in the public domain | [SQLCipher.txt](SQLCipher.txt) |
| OpenSSL 3.5.9 (The OpenSSL Project Authors) | The AES and HMAC code SQLCipher encrypts with | Apache License 2.0 | [OpenSSL.txt](OpenSSL.txt) |

Both are compiled into the app from source. SQLCipher is built by the
`libsqlite3-sys` crate (the copy in `patched/libsqlite3-sys`) from the
sources in the `sqlcipher-src` crate, at the version pinned in
`src-tauri/Cargo.lock`. OpenSSL is built by the Windows workflows from the
official release named in `.github/actions/openssl/release.env`. When either
version changes, update the table and replace the text with the one from
the new version's source (`sqlcipher/LICENSE-sqlcipher` in `sqlcipher-src`,
which is SQLCipher's own `LICENSE.md`; `LICENSE.txt` in OpenSSL's tarball).

## What the Licences page in the app shows

The Licences page (Settings, About, "Licences";
`src/features/settings/LicencesScreen.tsx`) bundles these texts and must show at least:

- **SQLCipher:** the name and version, "Copyright (c) 2025, ZETETIC LLC.
  All rights reserved.", and the whole of `SQLCipher.txt` (the three
  conditions and the disclaimer). The BSD licence requires this notice in the
  documentation or other materials that come with the app.
- **OpenSSL:** the name and version, "Copyright (c) 1998-2026 The OpenSSL
  Project Authors. All rights reserved." (from its `README.md`), and the whole Apache License 2.0
  (`OpenSSL.txt`), since the app is distributed with OpenSSL in it. OpenSSL 3
  has no NOTICE file, so there is nothing further to show. PIToolkit does not
  change OpenSSL's source.
- **SQLite:** a line saying that SQLite is in the public domain (no notice
  is required, but it says where the database engine comes from).
- A line saying that the full texts are also in the source code, in this
  folder.

The page needs no network access: the texts should be bundled with the app.
