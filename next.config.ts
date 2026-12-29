import type { NextConfig } from "next";

// ---------------------------------------------------------------------------
// Security headers (applied to every response).
//
// Content-Security-Policy notes — read before tightening:
//  - script-src keeps 'unsafe-inline' because Next's App Router writes inline
//    bootstrap/RSC scripts; removing it needs per-request nonces, which forces
//    every page to render dynamically. What the policy still does: no scripts
//    from other sites, no <object>/<embed>, no framing by other sites, forms
//    post only to this site, and the page can only talk to this site, the
//    Supabase project and the OCR CDN below, so injected markup can't send data
//    anywhere else.
//  - cdn.jsdelivr.net: receipt scanning (tesseract.js, lib/receiptOcr.ts) loads
//    its worker script, wasm core and English language data from there through
//    a blob: worker. 'wasm-unsafe-eval' is for that wasm. Self-host those files
//    (createWorker's workerPath / corePath / langPath options) to drop this.
//  - img-src allows any https image: company logos are a URL the company types,
//    and the landing page uses Unsplash photos.
//  - Dev builds skip the CSP: React Refresh needs eval and a websocket.
// ---------------------------------------------------------------------------
const supabaseOrigin = (() => {
  try {
    return process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin : null;
  } catch {
    return null;
  }
})();
const supabaseWs = supabaseOrigin ? supabaseOrigin.replace(/^http/, "ws") : null;

const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  ["connect-src 'self'", supabaseOrigin, supabaseWs, "https://*.supabase.co", "wss://*.supabase.co", "https://cdn.jsdelivr.net"].filter(Boolean).join(" "),
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "frame-src 'self'",
  "frame-ancestors 'self'",
  "form-action 'self'",
  "base-uri 'self'",
  "object-src 'none'",
].join("; ");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  // Customer portal / invoice links carry their secret in ?token=. With no
  // referrer sent, that URL can never reach another site through a link or an
  // embedded image.
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Permissions-Policy", value: "camera=(self), geolocation=(self), microphone=(), payment=(), usb=()" },
  ...(process.env.NODE_ENV === "production" ? [{ key: "Content-Security-Policy", value: contentSecurityPolicy }] : []),
];

const nextConfig: NextConfig = {
  // On/off only, never the key: shows the "Write it up" button once
  // GROQ_API_KEY is set. Read at build time, so adding the key needs a redeploy.
  env: { WRITE_UP_ON: process.env.GROQ_API_KEY ? "1" : "" },
  // @sparticuz/chromium's own code locates its bin/ folder via a path
  // relative to ITS OWN file location inside node_modules. If Next's
  // compiler bundles/relocates that code into a shared chunk (which
  // Turbopack does by default), that relative lookup breaks even
  // though the real files are still on disk — the exact "input
  // directory .../bin does not exist" error this app hit in
  // production. Marking it (and puppeteer-core, for the same reason)
  // as a server-external package tells Next to leave it as a normal
  // `require()` from node_modules at runtime instead of inlining it.
  // See https://github.com/Sparticuz/chromium#bundler-configuration.
  serverExternalPackages: ["@sparticuz/chromium", "puppeteer-core"],
  // Next.js's build-time file tracing decides what each serverless
  // function's deployment bundle contains. @sparticuz/chromium ships
  // its actual Chromium binary as compressed .br files that its own
  // JS never `require()`s directly (it extracts them at runtime), so
  // tracing misses them by default — the function deploys, but
  // chromium.executablePath() then fails at runtime because the
  // binary genuinely isn't there. This explicitly forces those files
  // into the one route that needs them. Kept alongside
  // serverExternalPackages above — externalizing fixes the relative
  // PATH lookup, this makes sure the actual bin files are copied into
  // the deployed function in the first place.
  outputFileTracingIncludes: {
    "/api/estimates/[id]/send-email": ["./node_modules/@sparticuz/chromium/bin/**"],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
      {
        // Files under public/ are served with a long-lived cache by
        // default. For a service worker that is actively harmful: the
        // browser would keep re-reading a stale sw.js, pinning users to
        // an old worker — and therefore an old caching strategy — long
        // after a deploy. `no-cache` forces revalidation on every
        // check, which is the standard recommendation for worker
        // scripts.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          // A worker can only control pages at or below the path it was
          // served from. sw.js is already at the root, so this is
          // insurance against a future move into a subdirectory
          // silently shrinking its scope.
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        // Same reasoning, gentler: the manifest changes rarely, but a
        // stale copy means renamed apps and new icons never reach
        // already-installed users.
        source: "/manifest.webmanifest",
        headers: [{ key: "Cache-Control", value: "public, max-age=0, must-revalidate" }],
      },
      {
        // The "OSR Estimates" app's manifest (/field), same reasoning.
        source: "/field/manifest.webmanifest",
        headers: [{ key: "Cache-Control", value: "public, max-age=0, must-revalidate" }],
      },
    ];
  },
};

export default nextConfig;
