/**
 * Shared client-side path for Before & After photo uploads (estimate-level
 * and per roof area). Every phone and browser goes through the same steps:
 *
 *   1. Give the file an extension if the browser left it off.
 *   2. Shrink large photos to JPEG (compressImageForUpload). Phone photos are
 *      often 4-12 MB; the upload route runs on Vercel, which rejects request
 *      bodies over 4.5 MB before our code runs.
 *   3. Refuse, with a readable message, a file that is still too big or that
 *      the browser could not decode (e.g. HEIC on Chrome).
 *   4. Send it, and turn any failure into a message the user can act on.
 *
 * The result is never silently dropped: every failure throws a
 * PhotoUploadError that the caller shows to the user.
 */
import { compressImageForUpload } from "@/lib/imageResize";

/** Vercel's serverless request-body cap is 4.5 MB; keep a margin for the multipart wrapper. */
export const PHOTO_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;

/** A failure the user should see as-is. */
export class PhotoUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PhotoUploadError";
  }
}

const EXTENSION_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/heic": "heic",
  "image/heif": "heif",
};

/** Gives a file a real extension when the browser left it off (some Android
 * galleries do), so the server's extension allowlist can accept it. */
export function withPhotoExtension(file: File): File {
  if (/\.[a-z0-9]+$/i.test(file.name)) return file;
  const ext = EXTENSION_BY_TYPE[file.type] ?? "jpg";
  return new File([file], `${file.name || "photo"}.${ext}`, { type: file.type || `image/${ext}` });
}

/** Shrinks the photo if needed and checks it will fit the upload limit. */
export async function preparePhotoForUpload(raw: File): Promise<File> {
  const named = withPhotoExtension(raw);
  const prepared = await compressImageForUpload(named);
  if (prepared.size > PHOTO_UPLOAD_MAX_BYTES) {
    throw new PhotoUploadError(
      "This photo is too large to upload from this device. Choose a smaller photo, or take it with the camera set to JPEG (Settings > Camera > Formats > Most Compatible)."
    );
  }
  return prepared;
}

/** Turns a failed upload response into a message the user can act on. The
 * body is read as text first, because a platform-level rejection (such as a
 * 413 from Vercel) is plain text, not the JSON our route returns. */
export function describePhotoUploadFailure(status: number, bodyText: string): string {
  if (status === 413) return "This photo is too large to upload. Choose a smaller photo and try again.";
  if (status === 401) return "Your session has expired. Sign in again, then retry the upload.";
  try {
    const parsed = JSON.parse(bodyText) as { error?: unknown };
    if (typeof parsed.error === "string" && parsed.error.trim()) return parsed.error;
  } catch {
    // Not JSON: fall through to the generic message.
  }
  return `The photo could not be uploaded (error ${status}). Try again.`;
}

export interface UploadEstimatePhotoInput {
  estimateId: string;
  /** Set for a roof area photo; omitted for an estimate-level photo. */
  areaId?: string;
  photoType: "before" | "after";
  file: File;
}

/** Prepares and uploads one photo. Resolves with the server's JSON reply;
 * rejects with a PhotoUploadError whose message is safe to show. */
export async function uploadEstimatePhoto(input: UploadEstimatePhotoInput): Promise<{ photo?: unknown }> {
  const prepared = await preparePhotoForUpload(input.file);

  const formData = new FormData();
  formData.append("file", prepared);
  formData.append("estimateId", input.estimateId);
  if (input.areaId) formData.append("areaId", input.areaId);
  formData.append("photoType", input.photoType);

  let res: Response;
  try {
    res = await fetch("/api/estimate-photos/upload", { method: "POST", body: formData });
  } catch (error) {
    // Only call it a connection problem when the device says it is offline.
    // Otherwise the browser rejected the request itself, so show its message.
    console.error("Photo upload request failed before a response:", error);
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      throw new PhotoUploadError("No connection. Check your signal or Wi-Fi, then try again.");
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new PhotoUploadError(`The browser could not send the photo (${reason}). Try again, or use a JPEG photo.`);
  }

  const bodyText = await res.text();
  if (!res.ok) throw new PhotoUploadError(describePhotoUploadFailure(res.status, bodyText));

  try {
    return JSON.parse(bodyText) as { photo?: unknown };
  } catch {
    throw new PhotoUploadError("The photo uploaded, but the reply could not be read. Refresh the page to check it.");
  }
}
