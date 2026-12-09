import { defineConfig, devices } from "@playwright/test";

/**
 * Mobile and desktop E2E runs for the photo upload flow. The tests need a
 * running app (`npm run dev`) and sign-in details; see e2e/photo-upload.spec.ts.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    trace: "retain-on-failure",
  },
  projects: [
    // iPhone: Safari (WebKit), where HEIC photos are picked and converted.
    { name: "iphone-safari", use: { ...devices["iPhone 13"] } },
    // Android: Chrome, the common Android browser.
    { name: "android-chrome", use: { ...devices["Pixel 7"] } },
    // Web: desktop Chrome.
    { name: "web-chrome", use: { ...devices["Desktop Chrome"] } },
  ],
});
