/**
 * Manifest for "OSR Estimates", the small estimates-only app under /field.
 *
 * A second installable app on the same site. It never touches the main
 * app's manifest (app/manifest.webmanifest, scope "/"):
 *  - its own `id`, so the browser treats it as a different app;
 *  - `scope: "/field/"`, so only /field pages open inside it and any link
 *    out (full project page, settings) opens in the browser / main app;
 *  - its own name and dark icon, so the two are told apart on a home screen.
 * Same origin, so the same login cookie works. The existing /sw.js
 * (scope "/") already covers /field; no second service worker.
 * The root layout links this file instead of the main one on /field pages.
 */
export function GET() {
  const manifest = {
    id: "/field",
    name: "OSR Estimates",
    short_name: "Estimates",
    description: "Active estimates: create, edit and send to customers.",
    start_url: "/field",
    scope: "/field/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f4f5f2",
    theme_color: "#1b2430",
    categories: ["business", "productivity"],
    icons: [
      { src: "/icons/field-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/field-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/field-icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
  return new Response(JSON.stringify(manifest), {
    headers: { "Content-Type": "application/manifest+json" },
  });
}
