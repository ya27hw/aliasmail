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

## Package verification

- The Apple Silicon Mac app launched with a separate empty profile. The database passed its integrity check. Both the key file and database had owner-only access. Mac packages use ad hoc signatures and have no Apple notarization.
- `npm run tauri android build -- --apk --target aarch64 armv7 x86_64 i686` produced a universal APK. Signature schemes v2 and v3 verified. The archive passed 16 KiB alignment checks and contains all four native libraries. No Android device was connected.
- The iOS build script compiles the existing OpenSSL dependency for the selected SDK. Direct Xcode builds worked when the Tauri CLI did not detect the installed simulator SDK. Both the iPhone 17 and iPad A16 simulators showed first-run setup on iOS 26.5. The device IPA targets both device families and is unsigned. Opening external web links on iOS may require copying the address from the confirmation dialog.
- Windows and Linux packages were built on GitHub. Their file formats were checked. Physical installation and live mailbox behavior were outside these tests.
- Both macOS archives passed signature checks after extraction, with no Homebrew library paths. The downloaded Apple Silicon binary started with a fresh profile and passed the database integrity check. The Linux DEB and RPM packages contain the matching architecture's executable. AppImage headers and Windows installer formats were checked.
