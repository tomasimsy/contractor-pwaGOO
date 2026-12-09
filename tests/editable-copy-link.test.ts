import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEditableCopyToken, EDITABLE_COPY_TTL_DAYS, verifyEditableCopyToken } from "@/lib/pdf/editableCopyLink";

const ESTIMATE_ID = "816f3cb0-c7a1-4f65-a46a-b34735ac3d70";
const SECRET = "x".repeat(48);
const OTHER_SECRET = "y".repeat(48);

describe("editable copy link tokens", () => {
  const saved = {
    editable: process.env.EDITABLE_LINK_SECRET,
    service: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };

  beforeEach(() => {
    process.env.EDITABLE_LINK_SECRET = SECRET;
    // Set to a value that must NOT be used for signing: signing ignores it.
    process.env.SUPABASE_SERVICE_ROLE_KEY = OTHER_SECRET;
  });

  afterEach(() => {
    process.env.EDITABLE_LINK_SECRET = saved.editable;
    process.env.SUPABASE_SERVICE_ROLE_KEY = saved.service;
  });

  it("round-trips to the estimate id", () => {
    const token = createEditableCopyToken(ESTIMATE_ID);
    expect(verifyEditableCopyToken(token)).toBe(ESTIMATE_ID);
  });

  it("does not depend on the service role key", () => {
    const token = createEditableCopyToken(ESTIMATE_ID);
    process.env.SUPABASE_SERVICE_ROLE_KEY = "a-completely-different-value-that-is-also-long";
    expect(verifyEditableCopyToken(token)).toBe(ESTIMATE_ID);
  });

  it("rejects a token signed with another secret (e.g. a forged link)", () => {
    const token = createEditableCopyToken(ESTIMATE_ID);
    process.env.EDITABLE_LINK_SECRET = OTHER_SECRET;
    expect(verifyEditableCopyToken(token)).toBeNull();
  });

  it("rejects an expired token", () => {
    const issuedAt = Date.now();
    const token = createEditableCopyToken(ESTIMATE_ID, issuedAt);
    const afterExpiry = issuedAt + (EDITABLE_COPY_TTL_DAYS + 1) * 86400 * 1000;
    expect(verifyEditableCopyToken(token, afterExpiry)).toBeNull();
  });

  it("refuses to sign when the secret is missing", () => {
    delete process.env.EDITABLE_LINK_SECRET;
    expect(() => createEditableCopyToken(ESTIMATE_ID)).toThrow(/EDITABLE_LINK_SECRET/);
  });

  it("refuses to sign with a short secret", () => {
    process.env.EDITABLE_LINK_SECRET = "too-short";
    expect(() => createEditableCopyToken(ESTIMATE_ID)).toThrow(/EDITABLE_LINK_SECRET/);
  });
});
