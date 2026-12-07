/**
 * Checks an uploaded file before it is stored: size limit, and an allowlist of
 * types. The stored content type comes from the file extension, never from the
 * browser, so a file can't be stored under a type it isn't (for example HTML
 * renamed to .jpg).
 */
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export const PHOTO_EXTENSIONS = ["jpg", "jpeg", "png", "gif", "webp", "heic", "heif"] as const;
export const RECEIPT_EXTENSIONS = ["pdf", "jpg", "jpeg", "png", "gif", "webp", "heic", "heif"] as const;
/** Certificates and W-9s arrive as PDFs or phone photos (same set the subcontractor upload always allowed). */
export const SUBCONTRACTOR_DOCUMENT_EXTENSIONS = ["pdf", "jpg", "jpeg", "png", "webp", "heic", "doc", "docx"] as const;
export const DOCUMENT_EXTENSIONS = ["pdf", "jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "doc", "docx", "xls", "xlsx"] as const;

export type UploadCheck = { error: string; contentType?: undefined } | { error?: undefined; contentType: string };

export function checkUpload(file: File | null, allowedExtensions: readonly string[]): UploadCheck {
  if (!file) return { error: "No file was uploaded." };
  if (file.size === 0) return { error: "The file is empty." };
  if (file.size > MAX_UPLOAD_BYTES) return { error: `The file is larger than ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.` };
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (!allowedExtensions.includes(ext) || !MIME_BY_EXTENSION[ext]) {
    return { error: `That file type is not allowed. Allowed: ${allowedExtensions.join(", ")}.` };
  }
  return { contentType: MIME_BY_EXTENSION[ext] };
}

// ---------------------------------------------------------------------------
// Content check. The extension allowlist above stops a ".html" upload, but a
// file named "receipt.jpg" can still hold anything. These are the opening
// bytes real files of each type start with; a file whose first bytes don't
// match what its extension claims is refused (for example HTML or a script
// renamed to .pdf or .jpg).
// ---------------------------------------------------------------------------

/** How many leading bytes are read to recognise a file. PDFs may carry a few
 * bytes of junk before "%PDF-", so the window is larger than the other types
 * need. */
export const SNIFF_BYTES = 1024;

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0) =>
  bytes.length >= offset + signature.length && signature.every((b, i) => bytes[offset + i] === b);

const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0));

const ZIP = [0x50, 0x4b, 0x03, 0x04]; // docx / xlsx are zip containers
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]; // legacy .doc / .xls

/** True when the leading bytes match what a file with this extension starts with. */
export function contentMatchesExtension(ext: string, bytes: Uint8Array): boolean {
  switch (ext) {
    case "pdf": {
      const head = Buffer.from(bytes.subarray(0, SNIFF_BYTES)).toString("latin1");
      return head.includes("%PDF-");
    }
    case "jpg":
    case "jpeg":
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case "png":
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "gif":
      return startsWith(bytes, ascii("GIF87a")) || startsWith(bytes, ascii("GIF89a"));
    case "webp":
      return startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8);
    case "heic":
    case "heif":
      // ISO base media: 4 size bytes, then "ftyp".
      return startsWith(bytes, ascii("ftyp"), 4);
    case "docx":
    case "xlsx":
      return startsWith(bytes, ZIP);
    case "doc":
      return startsWith(bytes, OLE) || startsWith(bytes, ZIP) || startsWith(bytes, ascii("{\\rtf"));
    case "xls":
      return startsWith(bytes, OLE) || startsWith(bytes, ZIP);
    default:
      return false;
  }
}

/** checkUpload plus the content check: reads the first bytes of the file and
 * confirms they are what the extension says. Use this in every upload route. */
export async function checkUploadFile(file: File | null, allowedExtensions: readonly string[]): Promise<UploadCheck> {
  if (file && typeof (file as File).arrayBuffer !== "function") return { error: "No file was uploaded." };
  const check = checkUpload(file, allowedExtensions);
  if (check.error || !file) return check;
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  if (!contentMatchesExtension(ext, head)) {
    return { error: `The file's contents don't match its .${ext} type. Upload a real ${ext.toUpperCase()} file.` };
  }
  return check;
}
