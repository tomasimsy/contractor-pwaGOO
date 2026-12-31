import { NextRequest } from "next/server";
import { serveStoredFile } from "@/lib/uploads/serveStoredFile";

/**
 * Serves files from the `company-documents` storage bucket — the
 * company logo AND every uploaded business document, both stored
 * there (see app/api/company-documents/upload/route.ts).
 *
 * ---------------------------------------------------------------
 * CONTENT TYPE IS DERIVED HERE, NEVER TAKEN FROM THE REQUEST
 * ---------------------------------------------------------------
 * This route used to honour a `contentType` query parameter:
 *
 *     const contentType = contentTypeParam || extToContentType[ext] || ...
 *
 * Nothing validates what a user actually uploads, so that let anyone
 * with an account store arbitrary bytes and then choose the
 * Content-Type they were served back with, from this app's own origin:
 *
 *     /api/company-documents/download?path=<uploaded>&contentType=text/html
 *
 * — stored XSS, running with the victim's session cookies on the same
 * origin as the whole app. The parameter is now ignored entirely and
 * the type is decided from the file extension against the fixed
 * allowlist below. The caller cannot influence it.
 *
 * Extensions NOT on the allowlist are served as application/octet-stream
 * and forced to download rather than render, so an unrecognised file can
 * never be interpreted as markup. `X-Content-Type-Options: nosniff`
 * stops the browser second-guessing that decision.
 *
 * SVG is deliberately absent from INLINE_TYPES: an SVG is a document
 * that can carry <script>, so rendering one inline on this origin is
 * the same hole by another name. An uploaded .svg downloads instead.
 *
 * AUTHORIZATION: storage RLS on the `company-documents` bucket is the
 * real boundary — those policies scope by the caller's company via the
 * object path (migration 20260805000100), and this client carries the
 * user's own session, not the service-role key. The explicit user check
 * below is defence in depth and returns a clean 401 rather than a
 * confusing 404: /api/* is exempt from proxy.ts's redirect (an API
 * caller must never receive login HTML), so this route is reachable
 * without a session and should say so plainly.
 */
export async function GET(request: NextRequest) {
  return serveStoredFile(request, "company-documents");
}
