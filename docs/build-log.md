# AliasMail 0.1.0 checks

This first public version includes the standalone app, its local test harness and a new icon. Setup explains the key and mailbox, lets users replace a rejected key and avoids a duplicate mailbox during retry. Compose shows a single recipient address, explains Auto and blocks unavailable senders. The native app uses a cross-platform source of randomness, honors the receiving login and TLS choice, limits network waits and records unencrypted delivery correctly.

| Command | Result |
| --- | --- |
| `npm ci` and `npm run build` in frontend | Production build succeeded |
| `npm test -- --maxWorkers=4` | 287 passed across 48 files |
| `cargo test --locked` in frontend/src-tauri | 137 passed |
| `python -m pytest -q` in backend | 189 passed, 2 skipped without private samples |
| `npm run e2e` | 22 passed in Chrome |
| `npx playwright test -c playwright.review.config.ts` | 9 passed in Chrome |
| `python3 docs/design/contrast_check.py` | 32 palette checks passed |

Chrome used local fake services. The screen review included phone widths and dark mode. The tests raised a future Rust compatibility warning in imap-proto and a Starlette warning about the test client. Neither affected the results.

The [desktop build workflow](../.github/workflows/desktop.yml) packages native apps. See [releases](https://github.com/ya27hw/aliasmail/releases) for the actual downloads and verification limits. Physical trackpad overscroll, a first-time user study and real provider delivery remain unverified.
