# libsqlite3-sys 0.30.1, built from the current SQLCipher

The SQL plugin uses sqlx 0.8, which needs `libsqlite3-sys` 0.30. That
release carries SQLCipher 4.5.7 (SQLite 3.45.3), several security releases
behind. This folder is a copy of `libsqlite3-sys` 0.30.1 that compiles the
current SQLCipher release instead, with SQLCipher's stock settings. sqlx and
the plugin are unchanged. `[patch.crates-io]` in `crates/dbfiles/Cargo.toml`,
`crates/protect/Cargo.toml` and `src-tauri/Cargo.toml` (each has its own lock
file) points them here.

**Delete this whole folder, and those three `[patch.crates-io]` sections,
once the SQL plugin moves to an sqlx that takes `libsqlite3-sys` 0.40 or
later.** That release takes its SQLCipher from `sqlcipher-src` itself, in the
same way. Then check SQLCipher stays quiet (see "Quiet" below).

## What differs from the crates.io release

No line of SQLCipher's, SQLite's or OpenSSL's source is changed, and none of
it is in this folder (about 180 KB). The sources come from the
`sqlcipher-src` crate, pinned to one exact release: `=420.0.0`, SQLCipher
4.20.0 on SQLite 3.54.1. The lock files pin its checksum.

- `Cargo.toml`: the `sqlcipher-src` build dependency, which every bundled
  build (`bundled`, `bundled-windows`, `bundled-sqlcipher`) turns on. Lines
  marked `PATCHED`.
- `build.rs`, lines marked `PATCHED`:
  - compile `sqlcipher-src`'s amalgamation (`sqlcipher.c`, with its
    `sqlite3.h`) instead of the crate's own `sqlcipher/sqlite3.c` or
    `sqlite3/sqlite3.c`;
  - with `bundled-sqlcipher`, add the defines SQLCipher 4.7 and later
    require, exactly as `libsqlite3-sys` 0.40 does:
    `SQLITE_EXTRA_INIT=sqlcipher_extra_init`,
    `SQLITE_EXTRA_SHUTDOWN=sqlcipher_extra_shutdown`, `HAVE_STDINT_H=1`;
  - with `bundled-sqlcipher`, `SQLCIPHER_LOG_LEVEL_DEFAULT=SQLCIPHER_LOG_NONE`
    (see "Quiet");
  - use the Rust declarations in `sqlcipher/` for both builds;
  - every other flag, and the OpenSSL wiring (`openssl-sys`), is as in
    0.30.1.
- Kept as they are: `src/`, `LICENSE`, and the Rust declarations in
  `sqlcipher/bindgen_bundled_version.rs`, which 0.30.1 generated from SQLite
  3.45.3's header. sqlx is compiled against exactly these, and SQLite keeps
  every older function and constant in newer releases, so they are correct
  for 3.54.1 too; they simply do not mention anything added since.
- Left out, because nothing here uses them: the crate's own SQLite 3.45.3
  and SQLCipher 4.5.7 sources (`sqlite3/`, `sqlcipher/sqlite3.c`, `.h`,
  `ext.h`, `LICENSE`), the pre-generated bindings for system libraries
  (`bindgen-bindings/`), the headers for generating bindings at build time
  (`wrapper.h`, `wrapper_ext.h`), the upgrade scripts and notes, and the
  crate's own README. The `wasm32-wasi` target, which needs
  `sqlite3/wasm32-wasi-vfs.c`, is not built.

To see the whole difference:

```
diff -ru ~/.cargo/registry/src/index.crates.io-*/libsqlite3-sys-0.30.1 patched/libsqlite3-sys
```

## The copy without encryption, which never ships

sqlx's query macros, which the SQL plugin turns on, link `libsqlite3-sys`
without SQLCipher into a helper program. Cargo runs that program only while
it compiles the app. It is never part of the app or the installer, and it
never opens a PI's records. Cargo builds it separately from the app's
SQLCipher, without the `bundled-sqlcipher` feature.

0.30.1 builds that copy from its own plain SQLite 3.45.3 sources (10 MB).
This copy builds it from the same pinned `sqlcipher-src` amalgamation,
without `SQLITE_HAS_CODEC`. That leaves out SQLCipher's encryption code, so
what is compiled is SQLite 3.54.1. It also keeps those 10 MB out of the
repository. The app itself is always built with `bundled-sqlcipher`, and the
test `the_engine_is_the_sqlcipher_release_this_build_pins`
(`crates/dbfiles/src/tests/encrypted.rs`) shows the engine the app links is
SQLCipher 4.20.0 on SQLite 3.54.1 with OpenSSL.

## Quiet

Since 4.6 SQLCipher writes its own warnings to stderr by default (for example
"hmac check failed" on a wrong key), outside the app's scrubbed log.
`SQLCIPHER_LOG_LEVEL_DEFAULT` is SQLCipher's documented switch (4.10 and
later) for its default log level, and setting it to none keeps every
connection quiet from the start. The test
`sqlcipher_writes_nothing_on_a_wrong_key` proves it. That test fails once
this folder is gone, as with `libsqlite3-sys` 0.40. Then send
`PRAGMA cipher_log_level = NONE` on every connection instead.

## Moving to the next SQLCipher release

1. Wait for `sqlcipher-src` to publish it (its version is
   `4MM.x.y+sqlcipher-4.MM.p-…`). Read SQLCipher's change log for the
   release, especially anything marked as a breaking change.
2. Change `=420.0.0` in `Cargo.toml` here to the new exact version, then run
   `cargo update -p sqlcipher-src` in `crates/dbfiles`, `crates/protect`
   and `src-tauri`.
3. Check the new sources against SQLCipher's signed release tag, as was
   done for 4.20.0. Every hand-written file in the tag (`src/*.c`,
   `src/*.h`, `ext/…`) should appear in `sqlcipher.c` unchanged, apart from
   the amalgamation's own rewrites: commented-out `#include` lines and the
   `SQLITE_API` / `SQLITE_PRIVATE` markers.
4. Update the pinned versions in the test
   `the_engine_is_the_sqlcipher_release_this_build_pins`, the table in
   `licenses/README.md` and the Licences page. Replace
   `licenses/SQLCipher.txt` if its text changed.
5. Run every check. All the encrypted fixtures in
   `crates/dbfiles/tests/fixtures/` must still open. Then add one written by
   the new release (`npm run fixture:encrypted-records`).

## OpenSSL

Not in this folder. The Windows app links the OpenSSL release named in
`.github/actions/openssl/release.env`, built from its official tarball by
that workflow step. Every other build (`cargo test` on a developer's
machine) compiles the `openssl-src` crate's copy instead; see
`CONTRIBUTING.md`.
