import { describe, expect, it } from "vitest";
import {
  PHOTO_UPLOAD_MAX_BYTES,
  PhotoUploadError,
  describePhotoUploadFailure,
  preparePhotoForUpload,
  withPhotoExtension,
} from "@/lib/uploads/photoUpload";

describe("withPhotoExtension", () => {
  it("keeps a file that already has an extension", () => {
    const file = new File(["x"], "IMG_1234.HEIC", { type: "image/heic" });
    expect(withPhotoExtension(file)).toBe(file);
  });

  it("names a file with no extension from its MIME type", () => {
    const file = new File(["x"], "photo", { type: "image/jpeg" });
    const named = withPhotoExtension(file);
    expect(named.name).toBe("photo.jpg");
    expect(named.type).toBe("image/jpeg");
  });

  it("falls back to .jpg when the type is unknown", () => {
    const file = new File(["x"], "capture", { type: "" });
    expect(withPhotoExtension(file).name).toBe("capture.jpg");
  });
});

describe("describePhotoUploadFailure", () => {
  it("explains a 413 as a size problem", () => {
    expect(describePhotoUploadFailure(413, "Request Entity Too Large")).toMatch(/too large/i);
  });

  it("asks for a fresh sign-in on 401", () => {
    expect(describePhotoUploadFailure(401, "")).toMatch(/sign in/i);
  });

  it("passes through the server's JSON error message", () => {
    expect(describePhotoUploadFailure(400, JSON.stringify({ error: "That file type is not allowed." }))).toBe(
      "That file type is not allowed."
    );
  });

  it("gives a generic message for a non-JSON body, never a parse error", () => {
    const message = describePhotoUploadFailure(500, "<html>Internal error</html>");
    expect(message).toContain("500");
    expect(message).not.toMatch(/Unexpected token|JSON/);
  });
});

describe("preparePhotoForUpload", () => {
  it("accepts a small photo and names it", async () => {
    const file = new File([new Uint8Array(1024)], "photo", { type: "image/jpeg" });
    const prepared = await preparePhotoForUpload(file);
    expect(prepared.name).toBe("photo.jpg");
  });

  it("refuses a photo that is still over the upload limit, with a readable reason", async () => {
    // Node has no canvas, so compression falls back to the original file.
    const big = new File([new Uint8Array(PHOTO_UPLOAD_MAX_BYTES + 1024)], "big.jpg", { type: "image/jpeg" });
    await expect(preparePhotoForUpload(big)).rejects.toBeInstanceOf(PhotoUploadError);
    await expect(preparePhotoForUpload(big)).rejects.toThrow(/too large/i);
  });
});
