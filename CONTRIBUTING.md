# Contributing to PIToolkit

Thank you for helping. PIToolkit is a small app for one private investigator on one computer, and it is kept that way on purpose: simple to install, simple to use, and safe with other people's records.

## Before you write code

- **Read [AGENTS.md](AGENTS.md).** It holds the rules every change follows, whether a person or an AI assistant writes it: how features plug in, how data is stored, what may be logged, and the checks to run.
- **Open an issue first for anything larger than a small fix**, so the approach can be agreed before you spend time on it. The [roadmap](ROADMAP.md) shows what is planned and what is deliberately left out.

## Never put real case information in an issue, a pull request or a test

Issues and pull requests are public. The people this app serves handle confidential matters. Use made-up names, `example.com` addresses and 555 phone numbers everywhere: in bug reports, screenshots, test data and commit messages. If you need to send something private to explain a problem, email it to support@pitoolkit.com instead.

## Setting up

You need [Node.js](https://nodejs.org) 22 or later and [Rust](https://rustup.rs) (stable).

```bash
npm install
npm run dev          # the screens in a browser, with an in-memory database (nothing is saved)
npm run tauri dev    # the real app (Windows)
```

`http://localhost:1420/?demo=1` adds sample contacts and cases to the browser preview.

## Before you open a pull request

```bash
npm run typecheck
npm test
npm run build
npm run check:start
cargo test --manifest-path crates/casefiles/Cargo.toml
cargo test --manifest-path crates/dbfiles/Cargo.toml
```

All of them must pass. The records crates (`crates/dbfiles`, `crates/protect`) compile SQLCipher and OpenSSL from source, which needs a C compiler and Perl. On your machine OpenSSL comes from the `openssl-src` crate (OpenSSL 3.5.5, for tests only); the Windows app is built with the newest 3.5 release, named in `.github/actions/openssl/release.env`, and the test `the_engine_is_the_sqlcipher_release_this_build_pins` knows which of the two it is looking at.

Then look at the screens you changed, at the app's normal window size (1200×835) and at 1000×700.

A pull request should do one thing, say what it does and how you checked it, and include tests for any data code it adds or changes. Database changes are new numbered files in `migrations/`; existing migration files are never edited, because installed copies have already run them.

## Licence

By contributing you agree that your work is released under the [MIT licence](LICENSE).
