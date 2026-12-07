import { describe, it, expect } from "vitest";
import { escapeHtml } from "../lib/html";
import { validateSignatureInput, isSafeDrawnSignature, MAX_DRAWN_SIGNATURE_CHARS } from "../lib/signatureValidation";
import { renderSignature, renderCompanyHeaderBlock, renderCompanyFooterBlock, pdfDocument } from "../lib/pdf/pdfLayout";
import { renderEstimateProposalHtml, type EstimateProposalData } from "../lib/pdf/estimateProposal";

/**
 * The customer portal link is a public credential, so the signature it
 * accepts is attacker-controlled input that later lands in PDFs opened by
 * staff (and rendered in a server-side browser). These tests pin that no
 * hostile text can become live markup.
 */

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
const HOSTILE = `<img src=x onerror="alert(1)"><script>fetch('//evil')</script>`;

describe("escapeHtml", () => {
  it("escapes the five characters that can break out of text or a quoted attribute", () => {
    expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe("&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;");
  });
  it("turns null, undefined and numbers into safe text", () => {
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(undefined)).toBe("");
    expect(escapeHtml(0)).toBe("0");
    expect(escapeHtml(12.5)).toBe("12.5");
  });
});

describe("validateSignatureInput", () => {
  it("accepts a drawn PNG data URL", () => {
    expect(validateSignatureInput("draw", PNG)).toEqual({ ok: true, value: PNG });
  });
  it("rejects a drawn value that is not a base64 PNG", () => {
    for (const bad of [
      `data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=`,
      `data:text/html;base64,PHNjcmlwdD4=`,
      `javascript:alert(1)`,
      `${PNG}" onerror="alert(1)`,
      `data:image/png;base64,AAAA"><script>`,
      "not a data url",
      "",
    ]) {
      expect(validateSignatureInput("draw", bad).ok).toBe(false);
    }
  });
  it("rejects an oversized drawn signature", () => {
    const huge = `data:image/png;base64,${"A".repeat(MAX_DRAWN_SIGNATURE_CHARS)}`;
    expect(validateSignatureInput("draw", huge).ok).toBe(false);
  });
  it("accepts a normal typed name, trimmed", () => {
    expect(validateSignatureInput("type", "  Jane O'Brien-Smith  ")).toEqual({ ok: true, value: "Jane O'Brien-Smith" });
  });
  it("rejects markup, control characters, empty and overlong typed signatures", () => {
    expect(validateSignatureInput("type", HOSTILE).ok).toBe(false);
    expect(validateSignatureInput("type", "Jane\u0000Doe").ok).toBe(false);
    expect(validateSignatureInput("type", "Jane\nDoe").ok).toBe(false);
    expect(validateSignatureInput("type", "   ").ok).toBe(false);
    expect(validateSignatureInput("type", "x".repeat(121)).ok).toBe(false);
    expect(validateSignatureInput("type", 42 as unknown).ok).toBe(false);
  });
  it("isSafeDrawnSignature only passes the safe shape", () => {
    expect(isSafeDrawnSignature(PNG)).toBe(true);
    expect(isSafeDrawnSignature(`${PNG}"`)).toBe(false);
    expect(isSafeDrawnSignature(null)).toBe(false);
  });
});

describe("renderSignature", () => {
  it("escapes a typed signature, even one stored before validation existed", () => {
    const html = renderSignature({ type: "type", value: HOSTILE, date: "2026-10-01" });
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;");
  });
  it("never puts an unsafe drawn value into an img src", () => {
    const html = renderSignature({ type: "draw", value: `x" onerror="alert(1)`, date: "2026-10-01" });
    expect(html).not.toContain("<img");
    expect(html).not.toContain("onerror");
    expect(html).toContain("Signature on file");
  });
  it("still shows a genuine drawn signature", () => {
    const html = renderSignature({ type: "draw", value: PNG, date: "2026-10-01" });
    expect(html).toContain(`<img src="${PNG}"`);
  });
  it("says Not Signed when there is no signature", () => {
    expect(renderSignature(null)).toContain("Not Signed");
  });
});

describe("shared PDF blocks escape company text", () => {
  const company = {
    company_name: `Acme <script>x</script>`,
    dba: `D"BA`,
    company_address: `1 <b>Main</b>`,
    company_phone: `555`,
    company_email: `a@b.c`,
    company_website: `site.com"><script>`,
    company_website_2: null,
    license_number: `<i>1</i>`,
    signature_name: `<u>Sam</u>`,
    signature_title: `Owner`,
    footer_message: `<script>bad()</script>`,
    logo_url: `https://x.test/l.png" onerror="alert(1)`,
  } as never;
  it("header", () => {
    const html = renderCompanyHeaderBlock(company, "http://localhost");
    expect(html).not.toContain("<script");
    expect(html).not.toContain(`" onerror=`);
    expect(html).toContain("Acme &lt;script&gt;");
  });
  it("footer", () => {
    const html = renderCompanyFooterBlock(company);
    expect(html).not.toContain("<script");
  });
  it("document title", () => {
    const html = pdfDocument({ docTitle: `</title><script>x</script>`, bodyHtml: "" });
    expect(html).not.toContain("<script>x</script>");
  });
});

describe("estimate proposal escapes every typed field", () => {
  function data(): EstimateProposalData {
    return {
      estimate: {
        id: "est-1",
        estimate_number: `<b>1</b>`,
        title: HOSTILE,
        description: HOSTILE,
        created_at: "2026-10-01T00:00:00Z",
        estimate_type: "standard",
        tax_rate: 0,
        markup: 0,
        discount: 0,
        deposit_amount: 0,
        terms_template: "custom",
        signature: { type: "type", value: HOSTILE, date: "2026-10-01" },
      },
      client: { name: HOSTILE, phone: HOSTILE, email: HOSTILE, address: HOSTILE },
      propertyAddress: "12 Main St",
      projectName: HOSTILE,
      estimateItems: [{ name: HOSTILE, description: HOSTILE, category: "labor", quantity: 1, unit: HOSTILE, unit_price: 1, total: 1, group_name: HOSTILE }],
      company: { default_deposit_percentage: 50, company_name: HOSTILE, company_address: HOSTILE, payment_instructions: HOSTILE },
      roofingAreas: [],
      roofingAreaPhotos: [],
      roofingAreaLineItems: [],
      estimatePhotosByType: { before: [], after: [] },
      photoUrl: (p: string) => `/photo/${p}`,
      origin: "http://localhost:3000",
      subtotal: 1,
      taxAmount: 0,
      markupAmount: 0,
      discountAmount: 0,
      approvedChangeOrderTotal: 0,
      total: 1,
      depositAmount: 0,
      totalMaterialCost: 0,
      totalLaborCost: 0,
      totalRoofTax: 0,
    } as unknown as EstimateProposalData;
  }

  it("leaves no live tag from any hostile field", () => {
    const { bodyHtml } = renderEstimateProposalHtml(data());
    expect(bodyHtml).not.toContain("<script");
    expect(bodyHtml).not.toContain("<img src=x");
    expect(bodyHtml).not.toContain("onerror=\"alert");
    // it still shows the (escaped) text, so nothing was silently dropped
    expect(bodyHtml).toContain("&lt;script&gt;");
  });
});
