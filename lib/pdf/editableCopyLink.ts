import { createHmac, timingSafeEqual } from "crypto";

/**
 * Signed, expiring links for the "editable PDF copy" of an estimate
 * (app/estimate-copy/[token]). The link is deliberately NOT the customer
 * portal token: someone holding it can read the estimate and edit text
 * in their own browser, but cannot open the portal, sign, or approve.
 *
 * Stateless (no DB column): the token is `<estimateId>.<expiry>.<sig>`,
 * signed with a key derived from EDITABLE_LINK_SECRET. That secret is its
 * own env var on purpose: it must never be the Supabase service role key
 * (or the anon key, which is public and would let anyone forge links). A
 * link can't be revoked early; it simply stops working at expiry.
 */
export const EDITABLE_COPY_TTL_DAYS = 30;

const MIN_SECRET_LENGTH = 32;

function key(purpose: string): Buffer {
  const secret = process.env.EDITABLE_LINK_SECRET;
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`EDITABLE_LINK_SECRET is not set or is shorter than ${MIN_SECRET_LENGTH} characters.`);
  }
  return createHmac("sha256", secret).update(`editable-estimate-copy:v1:${purpose}`).digest();
}

function sign(purpose: string, value: string): string {
  return createHmac("sha256", key(purpose)).update(value).digest("base64url").slice(0, 32);
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createEditableCopyToken(estimateId: string, now = Date.now()): string {
  const exp = Math.floor(now / 1000 + EDITABLE_COPY_TTL_DAYS * 86400).toString(36);
  const body = `${estimateId}.${exp}`;
  return `${body}.${sign("link", body)}`;
}

/** Returns the estimate id, or null if the token is malformed, forged or expired. */
export function verifyEditableCopyToken(token: string, now = Date.now()): string | null {
  const [id, exp, sig] = token.split(".");
  if (!id || !exp || !sig || !UUID.test(id)) return null;
  if (!same(sig, sign("link", `${id}.${exp}`))) return null;
  if (parseInt(exp, 36) * 1000 < now) return null;
  return id;
}

/** Per-image signature, so the image route only serves files this page itself referenced. */
export function signCopyImage(token: string, bucket: string, path: string): string {
  return sign("img", `${token}|${bucket}|${path}`);
}

export function verifyCopyImage(token: string, bucket: string, path: string, sig: string): boolean {
  return same(sig, signCopyImage(token, bucket, path));
}
