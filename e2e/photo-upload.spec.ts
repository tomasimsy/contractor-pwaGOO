import { test, expect, type Page } from "@playwright/test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Before & After photo uploads on a phone-sized viewport.
 *
 * Set these before running (`npx playwright test`):
 *   E2E_EMAIL, E2E_PASSWORD   an account in the company that owns the estimate
 *   E2E_ESTIMATE_PATH         the estimate page, e.g. /estimates/<id>, whose
 *                             Before & After section is visible
 *   E2E_HEIC_FILE             optional: a real .heic photo from an iPhone
 *
 * Without them the suite is skipped (it does not fail).
 */

const EMAIL = process.env.E2E_EMAIL;
const PASSWORD = process.env.E2E_PASSWORD;
const ESTIMATE_PATH = process.env.E2E_ESTIMATE_PATH;
const HEIC_FILE = process.env.E2E_HEIC_FILE;

const UPLOAD_ROUTE = "/api/estimate-photos/upload";
/** Vercel rejects request bodies over 4.5 MB before our code runs. */
const VERCEL_BODY_LIMIT = 4.5 * 1024 * 1024;

test.skip(
  !EMAIL || !PASSWORD || !ESTIMATE_PATH,
  "Set E2E_EMAIL, E2E_PASSWORD and E2E_ESTIMATE_PATH to run the photo upload tests."
);

async function signIn(page: Page) {
  await page.goto("/login");
  await page.locator('input[type="email"]').fill(EMAIL!);
  await page.locator('input[type="password"]').fill(PASSWORD!);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** Builds a large (about 8-12 MB) JPEG in the browser, the way a phone camera
 * produces one, and saves it to a temp file for the upload. */
async function makeLargeJpeg(page: Page): Promise<string> {
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 2500;
    canvas.height = 1875;
    const ctx = canvas.getContext("2d")!;
    const image = ctx.createImageData(canvas.width, canvas.height);
    for (let i = 0; i < image.data.length; i += 4) {
      image.data[i] = Math.random() * 255;
      image.data[i + 1] = Math.random() * 255;
      image.data[i + 2] = Math.random() * 255;
      image.data[i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/jpeg", 0.95));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  });
  const dir = mkdtempSync(path.join(tmpdir(), "photo-e2e-"));
  const file = path.join(dir, "IMG_large.jpg");
  writeFileSync(file, Buffer.from(base64, "base64"));
  return file;
}

test("large JPEG is shrunk before upload, then previewed with its saved URL", async ({ page }) => {
  await signIn(page);
  await page.goto(ESTIMATE_PATH!);

  const largePath = await makeLargeJpeg(page);
  const input = page.locator('input[type="file"]').first();

  const [request, response] = await Promise.all([
    page.waitForRequest((r) => r.url().includes(UPLOAD_ROUTE) && r.method() === "POST"),
    page.waitForResponse((r) => r.url().includes(UPLOAD_ROUTE) && r.request().method() === "POST"),
    input.setInputFiles(largePath),
  ]);

  // The bytes that left the phone must fit under the server's body limit.
  const sent = request.postDataBuffer()?.length ?? 0;
  expect(sent).toBeLessThan(VERCEL_BODY_LIMIT);

  expect(response.status()).toBe(200);
  const body = (await response.json()) as { photo: { storage_path: string } };
  const storagePath = body.photo.storage_path;
  expect(storagePath).toBeTruthy();

  // The preview shows the saved photo, served from its stored path.
  const preview = page.locator('img[alt="before photo"]').last();
  await expect(preview).toBeVisible();
  await expect(preview).toHaveAttribute("src", new RegExp(encodeURIComponent(storagePath).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("HEIC photo either uploads or shows a readable reason, never a silent failure", async ({ page }) => {
  test.skip(!HEIC_FILE, "Set E2E_HEIC_FILE to a .heic photo to run this check.");
  await signIn(page);
  await page.goto(ESTIMATE_PATH!);

  const input = page.locator('input[type="file"]').first();
  const responded = page.waitForResponse((r) => r.url().includes(UPLOAD_ROUTE) && r.request().method() === "POST", {
    timeout: 60_000,
  });
  await input.setInputFiles(HEIC_FILE!);

  const response = await responded.catch(() => null);
  if (response && response.ok()) {
    await expect(page.locator('img[alt="before photo"]').last()).toBeVisible();
  } else {
    // Refused before sending (the browser could not shrink it, or it is too large):
    // the user must see why.
    await expect(page.getByText(/too large|could not|smaller photo|not allowed|No connection/i).first()).toBeVisible({
      timeout: 15_000,
    });
  }
});
