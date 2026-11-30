# Flow 2.0 — Deployment Notes (Vercel version)

**Canonical domain:** https://flow2-0-ochre.vercel.app/
(`flow2.com` and `flow20.com` are already taken, so the free Vercel subdomain
`flow2-0-ochre.vercel.app` is the canonical host. It is the URL used in the page
title/meta, Open Graph tags, JSON-LD `SoftwareApplication`, `sitemap.xml`,
`robots.txt`, the footer, and the admin/login branding.)

## What this build is

A plain static site: Vite + React + TypeScript, built with
`npm run build` into `dist/`. No server of its own, no environment
variables, no API keys, no proprietary runtime. Only npm-published
packages. Accounts and creation records live in Firebase (Auth +
Firestore, project `flow-2-0`, free Spark plan) — see `firestore.rules`
and the "Firebase setup" section below. Image/video generation itself
still runs entirely in the browser (Pollinations + in-browser camera
moves).

## Firebase setup (do once, in the Firebase Console)

1. Project `flow-2-0` already exists (free Spark plan, no billing).
   Email/Password auth is enabled; Firestore `(default)` is in
   `asia-south1` in production mode.
2. **Deploy the security rules:** open the Firebase Console →
   Firestore Database → Rules, paste in the contents of
   `firestore.rules` from this repo root, and Publish. Until the rules
   are deployed the database denies everything and the app shows
   "Database rules are being set up — please try again shortly".
3. **Enable Google sign-in:** open the Firebase Console →
   Authentication → Sign-in method, enable the **Google** provider
   (Email/Password stays enabled too). Then go to Authentication →
   Settings → Authorized domains and add **flow2-0-ochre.vercel.app**
   (Firebase only authorizes its own domains by default — without this
   the Google pop-up fails with an "unauthorized domain" error). The
   app code already wires the "Continue with Google" button to
   `signInWithPopup` (see `signInWithGoogle` in `src/lib/store.ts`).
4. The site owner / admin is decided by email: `gamerlazy590@gmail.com`
   (see `ADMIN_EMAIL` in `src/lib/firebase.ts` and `firestore.rules`).

## Deploying to Vercel (free tier)

1. Push this project to the GitHub repo `gamerlazy590-maker/flow2-0`
   (replacing the old, non-deployable code).
2. Import the repo in Vercel as project **`flow2-0`** — that is what makes
   the deployment land on `https://flow2-0-ochre.vercel.app`.
3. `vercel.json` at the project root already declares:
   - `buildCommand: npm run build`
   - `outputDirectory: dist`
   - SPA rewrites for `/studio` and `/admin`
   - Baseline security headers (`X-Content-Type-Options`, `Referrer-Policy`)
4. No environment variables are required.

## Post-deploy checklist

- Open https://flow2-0-ochre.vercel.app/ and confirm the title reads
  "Flow 2.0 — Free AI Video & Image Generator".
- Deploy `firestore.rules` in the Firebase Console (see above), then
  register with `gamerlazy590@gmail.com` — that email is the site owner
  and unlocks `/admin`.
- Generate one image and one video; confirm the 8-second clip plays and
  downloads as WebM and as MP4.
- Sign in from a second browser/device and confirm the account and
  creations are there (real cross-device sync).
- Submit `https://flow2-0-ochre.vercel.app/sitemap.xml` in Google Search Console.
