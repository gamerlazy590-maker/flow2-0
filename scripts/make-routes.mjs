// Flow 2.0 — make app, legal, and SEO landing routes load as real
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
const seoData = JSON.parse(
  readFileSync(join(root, "src", "seo-pages.json"), "utf8"),
);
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
  ...Object.fromEntries(
    seoData.pages.map((page) => [
      page.slug,
      {
        title: page.title,
        description: page.metaDescription,
        keywords: page.keywords,
        robots: "index, follow, max-image-preview:large, max-snippet:-1",
        page,
      },
    ]),
  ),
};

const escapeHtml = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function replaceStructuredData(html, route, meta, url) {
  return html.replace(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
    (_match, json) => {
      const data = JSON.parse(json);
      const graph = (data["@graph"] || []).filter(
        (entity) => entity["@type"] !== "FAQPage",
      );
      if (meta.page) {
        graph.push({
          "@type": "WebPage",
          "@id": `${url}#webpage`,
          url,
          name: meta.title,
          description: meta.description,
          inLanguage: "en-US",
          isPartOf: { "@id": `${SITE}/#website` },
          about: { "@id": `${SITE}/#app` },
        });
        graph.push({
          "@type": "FAQPage",
          "@id": `${url}#faq`,
          mainEntity: meta.page.faq.map((item) => ({
            "@type": "Question",
            name: item.q,
            acceptedAnswer: { "@type": "Answer", text: item.a },
          })),
        });
      }
      const next = JSON.stringify({ ...data, "@graph": graph }, null, 2).replaceAll(
        "</script",
        "<\\/script",
      );
      return `<script type="application/ld+json">\n${next}\n    </script>`;
    },
  );
}

function replaceNoscript(html, meta) {
  if (!meta.page) return html;
  const related = seoData.pages
    .filter((page) => page.slug !== meta.page.slug)
    .map(
      (page) =>
        `<a href="/${page.slug}">${escapeHtml(page.navLabel)}</a>`,
    )
    .join(" · ");
  const sections = (meta.page.sections || [])
    .map(
      (section) =>
        `<h2>${escapeHtml(section.heading)}</h2>` +
        section.paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join("") +
        (section.bullets?.length
          ? `<ul>${section.bullets.map((bullet) => `<li>${escapeHtml(bullet)}</li>`).join("")}</ul>`
          : ""),
    )
    .join("");
  const examples = meta.page.examples?.length
    ? `<h2>Copyable example prompts</h2><ul>${meta.page.examples
        .map(
          (example) =>
            `<li><strong>${escapeHtml(example.label)}:</strong> ${escapeHtml(example.prompt)} — ${escapeHtml(example.note)}</li>`,
        )
        .join("")}</ul>`
    : "";
  const faqs = `<h2>Frequently asked questions</h2>${meta.page.faq
    .map((item) => `<h3>${escapeHtml(item.q)}</h3><p>${escapeHtml(item.a)}</p>`)
    .join("")}`;
  const fallback = `<noscript>
      <h1>${escapeHtml(meta.page.h1)}</h1>
      <p>${escapeHtml(meta.page.intro)}</p>
      ${sections}
      ${examples}
      ${faqs}
      <p><a href="/studio">${escapeHtml(meta.page.cta)}</a> · <a href="/">Flow 2.0 home</a> · ${related}</p>
      <p>Free account and sign-in required before generation. Please enable JavaScript to use the Creation Studio.</p>
    </noscript>`;
  return html.replace(/<noscript>[\s\S]*?<\/noscript>/, fallback);
}

for (const [route, meta] of Object.entries(ROUTES)) {
  const url = `${SITE}/${route}`;
  let html = base
    .replace(/<title>.*?<\/title>/, `<title>${escapeHtml(meta.title)}</title>`)
    .replace(
      /(<meta\s+name="description"\s+content=")[^"]*(")/,
      `$1${escapeHtml(meta.description)}$2`,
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
      `<meta property="og:title" content="${escapeHtml(meta.title)}" />`,
    )
    .replace(
      /(<meta\s+property="og:description"\s+content=")[^"]*(")/,
      `$1${escapeHtml(meta.description)}$2`,
    )
    .replace(
      /<meta property="og:url" content="[^"]*" \/>/,
      `<meta property="og:url" content="${url}" />`,
    )
    .replace(
      /<meta name="twitter:title" content="[^"]*" \/>/,
      `<meta name="twitter:title" content="${escapeHtml(meta.title)}" />`,
    )
    .replace(
      /(<meta\s+name="twitter:description"\s+content=")[^"]*(")/,
      `$1${escapeHtml(meta.description)}$2`,
    );
  if (meta.keywords) {
    html = html.replace(
      /(<meta\s+name="keywords"\s+content=")[^"]*(")/,
      `$1${escapeHtml(meta.keywords)}$2`,
    );
  }
  html = replaceStructuredData(html, route, meta, url);
  html = replaceNoscript(html, meta);
  const dir = join(root, "dist", route);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), html);
  console.log(`make-routes: wrote dist/${route}/index.html`);
}
