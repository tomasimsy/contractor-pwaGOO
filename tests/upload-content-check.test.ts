import { describe, it, expect } from "vitest";
import {
  checkUploadFile,
  contentMatchesExtension,
  PHOTO_EXTENSIONS,
  SUBCONTRACTOR_DOCUMENT_EXTENSIONS,
  MAX_UPLOAD_BYTES,
} from "../lib/uploads/validateUpload";

/**
 * Uploads are checked by size, extension and now by what the file really is,
 * so HTML or a script renamed to .jpg / .pdf is refused instead of being
 * stored under an image or document name.
 */

const bytes = (...b: number[]) => new Uint8Array(b);
const text = (s: string) => new TextEncoder().encode(s);
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const file = (name: string, data: Uint8Array, type = "application/octet-stream") => new File([data as BlobPart], name, { type });

const PNG = concat(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), text("rest"));
const JPG = concat(bytes(0xff, 0xd8, 0xff, 0xe0), text("JFIF"));
const PDF = text("%PDF-1.7\n1 0 obj");
const HTML = text(`<html><script>alert(1)</script></html>`);

describe("contentMatchesExtension", () => {
  it("recognises real files of each type", () => {
    expect(contentMatchesExtension("png", PNG)).toBe(true);
    expect(contentMatchesExtension("jpg", JPG)).toBe(true);
    expect(contentMatchesExtension("jpeg", JPG)).toBe(true);
    expect(contentMatchesExtension("pdf", PDF)).toBe(true);
    expect(contentMatchesExtension("gif", text("GIF89a...."))).toBe(true);
    expect(contentMatchesExtension("webp", concat(text("RIFF"), bytes(1, 2, 3, 4), text("WEBPVP8 ")))).toBe(true);
    expect(contentMatchesExtension("heic", concat(bytes(0, 0, 0, 24), text("ftypheic")))).toBe(true);
    expect(contentMatchesExtension("docx", concat(bytes(0x50, 0x4b, 0x03, 0x04), text("x")))).toBe(true);
    expect(contentMatchesExtension("xlsx", concat(bytes(0x50, 0x4b, 0x03, 0x04), text("x")))).toBe(true);
    expect(contentMatchesExtension("doc", bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1))).toBe(true);
    expect(contentMatchesExtension("xls", bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1))).toBe(true);
  });
  it("allows a PDF that has a few bytes before the header", () => {
    expect(contentMatchesExtension("pdf", concat(text("\r\n  "), PDF))).toBe(true);
  });
  it("refuses HTML or script content under any allowed extension", () => {
    for (const ext of ["png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "pdf", "doc", "docx", "xls", "xlsx"]) {
      expect(contentMatchesExtension(ext, HTML)).toBe(false);
    }
  });
  it("refuses a type that is not on the list", () => {
    expect(contentMatchesExtension("html", HTML)).toBe(false);
    expect(contentMatchesExtension("svg", text("<svg onload=alert(1)>"))).toBe(false);
  });
  it("refuses a PNG presented as a JPG", () => {
    expect(contentMatchesExtension("jpg", PNG)).toBe(false);
  });
});

describe("checkUploadFile", () => {
  it("accepts a real photo and takes the content type from the extension, not the browser", async () => {
    const result = await checkUploadFile(file("roof.PNG", PNG, "text/html"), PHOTO_EXTENSIONS);
    expect(result).toEqual({ contentType: "image/png" });
  });
  it("rejects HTML renamed to .jpg", async () => {
    const result = await checkUploadFile(file("roof.jpg", HTML, "image/jpeg"), PHOTO_EXTENSIONS);
    expect(result.error).toMatch(/contents don't match/i);
  });
  it("rejects a disallowed extension before reading the file", async () => {
    const result = await checkUploadFile(file("page.html", HTML, "text/html"), PHOTO_EXTENSIONS);
    expect(result.error).toMatch(/not allowed/i);
  });
  it("rejects empty, missing and oversized files", async () => {
    expect((await checkUploadFile(file("a.png", new Uint8Array()), PHOTO_EXTENSIONS)).error).toMatch(/empty/i);
    expect((await checkUploadFile(null, PHOTO_EXTENSIONS)).error).toMatch(/no file/i);
    const big = new File([new Uint8Array(MAX_UPLOAD_BYTES + 1)], "big.png");
    expect((await checkUploadFile(big, PHOTO_EXTENSIONS)).error).toMatch(/larger than/i);
  });
  it("rejects a form value that is not a file", async () => {
    expect((await checkUploadFile("not a file" as unknown as File, PHOTO_EXTENSIONS)).error).toMatch(/no file/i);
  });
  it("keeps the subcontractor document types it always allowed, and nothing more", async () => {
    expect((await checkUploadFile(file("w9.pdf", PDF, "text/html"), SUBCONTRACTOR_DOCUMENT_EXTENSIONS)).contentType).toBe("application/pdf");
    expect((await checkUploadFile(file("cert.docx", concat(bytes(0x50, 0x4b, 0x03, 0x04), text("x"))), SUBCONTRACTOR_DOCUMENT_EXTENSIONS)).contentType).toContain("wordprocessingml");
    expect((await checkUploadFile(file("sheet.xlsx", concat(bytes(0x50, 0x4b, 0x03, 0x04), text("x"))), SUBCONTRACTOR_DOCUMENT_EXTENSIONS)).error).toMatch(/not allowed/i);
    expect((await checkUploadFile(file("w9.pdf", HTML, "application/pdf"), SUBCONTRACTOR_DOCUMENT_EXTENSIONS)).error).toMatch(/contents don't match/i);
  });
});
