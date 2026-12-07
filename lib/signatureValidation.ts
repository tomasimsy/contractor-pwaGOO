// What a customer-supplied signature is allowed to look like.
//
// The customer portal routes are public (the link token is the only
// credential), so the signature value is attacker-controlled input that later
// ends up in PDFs and emails opened by staff. It is checked here when it is
// received, and escaped again wherever it is rendered (renderSignature).

export type SignatureType = "draw" | "type";

/** A drawn signature is the canvas' PNG data URL. 400x150 canvases come out
 * well under 100 KB; the cap leaves room for larger screens, not abuse. */
export const MAX_DRAWN_SIGNATURE_CHARS = 750_000;
export const MAX_TYPED_SIGNATURE_CHARS = 120;

const DRAWN_SIGNATURE = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;

/** True only for a base64 PNG data URL within the size cap: the one shape that
 * is safe to put inside an <img src="..."> attribute. */
export function isSafeDrawnSignature(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_DRAWN_SIGNATURE_CHARS && DRAWN_SIGNATURE.test(value);
}

export type SignatureCheck = { ok: true; value: string } | { ok: false; message: string };

export function validateSignatureInput(type: SignatureType, rawValue: unknown): SignatureCheck {
  if (typeof rawValue !== "string") return { ok: false, message: "The signature is missing." };

  if (type === "draw") {
    if (!isSafeDrawnSignature(rawValue)) return { ok: false, message: "The drawn signature could not be read. Please draw it again." };
    return { ok: true, value: rawValue };
  }

  const value = rawValue.trim();
  if (!value) return { ok: false, message: "Please type your name to sign." };
  if (value.length > MAX_TYPED_SIGNATURE_CHARS) {
    return { ok: false, message: `A typed signature can be at most ${MAX_TYPED_SIGNATURE_CHARS} characters.` };
  }
  // A name has no markup or control characters. Rejecting them here is a
  // second layer; the renderers escape regardless.
  // eslint-disable-next-line no-control-regex
  if (/[<>\u0000-\u001f\u007f]/.test(value)) return { ok: false, message: "A typed signature can't contain < > or control characters." };
  return { ok: true, value };
}
