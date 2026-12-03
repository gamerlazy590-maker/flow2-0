// Flow 2.0 — make /studio, /admin, /terms and /privacy load as real
// static pages, each with its own SEO meta (title/description/canonical/
// robots) instead of inheriting the homepage's.
//
// Vercel's rewrites in vercel.json are not taking effect on this project
// (stale dashboard Build/Output overrides), so these routes return
// Vercel 404s even though the app is a single-page app. The reliable fix
// that needs no dashboard change: ship real copies of the built index.html
// at dist/<route>/index.html. Vercel serves existing static files
// directly, and the app picks the view from the URL path, so every route
// opens the right screen.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "dist", "index.html");
if (!existsSync(src)) {
  console.error("make-routes: dist/index.html not found — run vite build first");
  process.exit(1);
}
const base = readFileSync(src, "utf8");
const SITE = "https://flow2-0-ochre.vercel.app";
const ROUTES = {
  studio: {
    title: "Creation Studio — Flow 2.0 Free AI Video & Image Generator",
    description:
      "Create unlimited free 8-second AI videos and unlimited HD images from a text prompt in the Flow 2.0 Creation Studio. No credit card required.",
    robots: "noindex, follow",
  },
  admin: {
    title: "Admin — Flow 2.0",
    description: "Flow 2.0 admin dashboard.",
    robots: "noindex, nofollow",
  },
  terms: {
    title: "Terms of Service — Flow 2.0",
    description:
      "Terms of Service for Flow 2.0, the free AI video and image generator: accounts, generated content ownership, acceptable use and limitations.",
    robots: "index, follow, max-image-preview:large, max-snippet:-1",
  },
  privacy: {
    title: "Privacy Policy — Flow 2.0",
    description:
      "Privacy Policy for Flow 2.0, the free AI video and image generator: what account and creation data is stored, Firebase storage, and analytics.",
    robots: "index, follow, max-image-preview:large, max-snippet:-1",
  },
};
for (const [route, meta] of Object.entries(ROUTES)) {
  const url = `${SITE}/${route}`;
  let html = base
    .replace(/<title>.*?<\/title>/, `<title>${meta.title}</title>`)
    .replace(
      /(<meta\s+name="description"\s+content=")[^"]*(")/,
      `$1${meta.description}$2`,
    )
    .replace(
      /<meta name="robots" content="[^"]*" \/>/,
      `<meta name="robots" content="${meta.robots}" />`,
    )
    .replace(
      /<link rel="canonical" href="[^"]*" \/>/,
      `<link rel="canonical" href="${url}" />`,
    )
    .replace(
      /<meta property="og:title" content="[^"]*" \/>/,
      `<meta property="og:title" content="${meta.title}" />`,
    )
    .replace(
      /(<meta\s+property="og:description"\s+content=")[^"]*(")/,
      `$1${meta.description}$2`,
    )
    .replace(
      /<meta property="og:url" content="[^"]*" \/>/,
      `<meta property="og:url" content="${url}" />`,
    )
    .replace(
      /<meta name="twitter:title" content="[^"]*" \/>/,
      `<meta name="twitter:title" content="${meta.title}" />`,
    );
  const dir = join(root, "dist", route);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), html);
  console.log(`make-routes: wrote dist/${route}/index.html`);
}
