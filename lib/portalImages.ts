/**
 * Photo and logo links for customers. The staff download routes need a
 * login, so a customer (or the server printing the emailed PDF) gets a broken
 * picture from them. These links carry the estimate's or invoice's own
 * customer token instead; app/api/portal/image checks it.
 */
export function portalPhotoUrl(token: string, storagePath: string, origin = ""): string {
  return `${origin}/api/portal/image?token=${encodeURIComponent(token)}&path=${encodeURIComponent(storagePath)}`;
}

/** Storage path of a logo uploaded in Settings, or null for a web address. */
export function logoStoragePath(logoUrl: string | null | undefined): string | null {
  if (!logoUrl?.startsWith("/api/company-documents/download?")) return null;
  const path = new URLSearchParams(logoUrl.slice(logoUrl.indexOf("?"))).get("path");
  return path?.startsWith("logos/") ? path : null;
}

/** The logo as a customer can load it. Web addresses are returned as they are. */
export function portalLogoUrl(token: string, logoUrl: string | null, origin: string): string | null {
  return logoStoragePath(logoUrl) ? `${origin}/api/portal/image?token=${encodeURIComponent(token)}&logo=1` : logoUrl;
}
