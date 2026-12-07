import { defineConfig } from "@playwright/test";

/**
 * Browser tests against the two built sites (`npm run build` first): the invitation (dist/, :8000) and the
 * announcement (dist-announcement/, :8001), each served by `vite preview` as it will be deployed. Headless
 * Chromium draws WebGL in software, so frame times here are for comparing runs, not absolute.
 * CHROME_PATH=/usr/bin/google-chrome uses an installed Chrome instead of Playwright's Chromium.
 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:8000/",
    launchOptions: {
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
      args: ["--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"],
    },
  },
  webServer: [
    { command: "npx vite preview --port 8000 --strictPort", url: "http://localhost:8000/", reuseExistingServer: !process.env.CI, timeout: 60_000 },
    { command: "npx vite preview --mode announcement --port 8001 --strictPort", url: "http://localhost:8001/", reuseExistingServer: !process.env.CI, timeout: 60_000 },
  ],
});
