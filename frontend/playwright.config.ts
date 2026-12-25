import { defineConfig, devices } from "@playwright/test";

// The app and its fakes run from backend/tests/e2e/harness.py. The installed Google Chrome is used,
// so no browser has to be downloaded.
export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  fullyParallel: false,
  reporter: "list",
  timeout: 60_000,
  use: {
    baseURL: "http://127.0.0.1:8041",
    ...devices["Desktop Chrome"],
    ...(process.env.CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.CHROMIUM_PATH } } : { channel: "chrome" }),
    viewport: { width: 1280, height: 800 },
  },
  webServer: {
    command: "npx vite build && ../backend/.venv/bin/python ../backend/tests/e2e/harness.py",
    url: "http://127.0.0.1:8041/api/health",
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
