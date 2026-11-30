/**
 * End-to-end audit against a deployed or local build, signed in as a
 * dedicated TEST account. Run with:
 *
 *   APP_URL=https://<preview>.vercel.app \
 *   TEST_EMAIL=test@gmail.com TEST_PASSWORD='...' \
 *   npx playwright test tests/e2e-full-audit.spec.ts
 *
 * Isolation: everything here runs as TEST_EMAIL. Never point this at the
 * owner's main account. Records created by the suite are named with the
 * prefix "QA-" so they can be found and removed afterwards.
 *
 * STATUS: written but NOT yet executed. Selectors were chosen from the
 * page text seen on the live preview; expect to adjust a few after the
 * first run. Install first: npm i -D @playwright/test && npx playwright install chromium
 */
import { test, expect, Page } from "@playwright/test";

const APP_URL = process.env.APP_URL ?? "http://localhost:3000";
const TEST_EMAIL = process.env.TEST_EMAIL ?? "";
const TEST_PASSWORD = process.env.TEST_PASSWORD ?? "";

const money = (s: string) => Number(s.replace(/[$,\s]/g, ""));

async function signIn(page: Page) {
  if (!TEST_EMAIL || !TEST_PASSWORD) throw new Error("Set TEST_EMAIL and TEST_PASSWORD.");
  await page.goto(`${APP_URL}/login`);
  await page.getByLabel(/email/i).fill(TEST_EMAIL);
  await page.getByLabel(/password/i).fill(TEST_PASSWORD);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(/dashboard/, { timeout: 30_000 });
}

/** Wait for the skeleton "Loading…" text to clear before reading figures. */
async function settle(page: Page) {
  await expect(page.getByText("Loading…")).toHaveCount(0, { timeout: 30_000 });
}

test.describe("Every page loads without console errors", () => {
  const pages = ["/dashboard", "/clients", "/projects", "/estimates", "/invoices", "/payments", "/reports"];
  for (const path of pages) {
    test(`${path} renders`, async ({ page }) => {
      const errors: string[] = [];
      const failedRequests: string[] = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      page.on("response", (r) => {
        if (r.status() >= 400) failedRequests.push(`${r.status()} ${r.request().method()} ${r.url()}`);
      });
      await signIn(page);
      await page.goto(`${APP_URL}${path}`);
      await settle(page);
      expect(errors, `console errors on ${path}\nFailed requests:\n${failedRequests.join("\n")}`).toEqual([]);
    });
  }
});

test.describe("Known bugs", () => {
  test("Invoices: Overdue card counts past-due invoices, including partly paid ones", async ({ page }) => {
    await signIn(page);
    await page.goto(`${APP_URL}/invoices`);
    await settle(page);
    // The summary strip shows the label "Overdue" above its amount.
    const label = page.getByText("Overdue", { exact: true }).first();
    await expect(label).toBeVisible({ timeout: 15_000 });
    const strip = await label.locator("xpath=ancestor::*[.//*[contains(text(),'$')]][1]").innerText();
    const amount = money(strip.match(/\$[\d,]+\.\d{2}/)?.[0] ?? "$0");
    // Before the fix this read $0.00 while past-due partly paid invoices existed.
    // Any past-due open invoice in the table means the amount must be above zero.
    const pastDueRows = await page.locator("tr", { hasText: /Partially paid|Unpaid|Sent/i }).count();
    if (pastDueRows > 0) expect(amount).toBeGreaterThan(0);
  });

  test("Payments: summary cards show amount and count separately", async ({ page }) => {
    await signIn(page);
    await page.goto(`${APP_URL}/payments`);
    await settle(page);
    // A correct card reads like "$195.00 · 3 payments". The bug read "$195.003".
    const amounts = await page.locator("button", { hasText: /THIS YEAR|THIS MONTH/ }).allInnerTexts();
    for (const t of amounts) {
      expect(t).not.toMatch(/\$[\d,]+\.\d{2}\d\b(?!\s*·)/);
    }
  });

  test("Reports: no payee name ends in a stray symbol or a one-letter word", async ({ page }) => {
    await signIn(page);
    await page.goto(`${APP_URL}/reports`);
    await settle(page);
    const rows = await page.locator("table tbody tr").allInnerTexts();
    for (const row of rows) {
      const name = row.split("\t")[0] ?? "";
      expect(name).not.toMatch(/[<>|~^_=\\{}\[\]*#@]/);
      expect(name).not.toMatch(/\b\w\b/);
    }
  });

  test("Reports: the signed-in account email is not listed as a vendor", async ({ page }) => {
    await signIn(page);
    await page.goto(`${APP_URL}/reports`);
    await settle(page);
    await expect(page.getByText(TEST_EMAIL, { exact: false })).toHaveCount(0);
  });

  test("Estimates: a $0 estimate cannot be converted to an invoice", async ({ page }) => {
    await signIn(page);
    await page.goto(`${APP_URL}/estimates`);
    await settle(page);
    // Pick a row whose TOTAL column reads $0.00 and try to convert it.
    const zeroRow = page.locator("tr", { hasText: "$0.00" }).first();
    test.skip((await zeroRow.count()) === 0, "No $0 estimate on this account to test against.");
    await zeroRow.click();
    await page.getByRole("button", { name: /convert to invoice/i }).click();
    await expect(page.getByText(/totals \$0/i)).toBeVisible();
  });
});

test.describe("Public customer links need no login", () => {
  test("a token URL opens without a session", async ({ browser }) => {
    const token = process.env.QA_PUBLIC_TOKEN ?? "";
    test.skip(!token, "Set QA_PUBLIC_TOKEN to a sample estimate's token URL to run.");
    const ctx = await browser.newContext(); // no cookies, no session
    const page = await ctx.newPage();
    await page.goto(`${APP_URL}/public/estimates/${process.env.QA_ESTIMATE_ID}?t=${token}`);
    await expect(page.getByText(/total/i).first()).toBeVisible({ timeout: 20_000 });
    await ctx.close();
  });
});
