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
