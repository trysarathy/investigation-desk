# Clearline marketing website

Next.js 15 + Tailwind static site (`output: "export"` → `out/`). No backend, no analytics, no cookies.

Pages: `/` Home · `/developers` · `/security` · `/about` · `/contact` · `/privacy`. The v2 pages (`/platform`, `/connect`, `/control`, `/use-cases`, `/onchain`, `/trial`, `/replay`) still build, forward to the matching homepage section and are `noindex` (see `RETIRED` in `lib/site.ts`).

## Website v3 (in progress, approved 22 Dec 2026)

Design source: `docs/design/website-v3/` on branch `design/website-v3-mockup` (`mockup.html` wins over the PNGs). Tokens in `app/site-v3.css` (`--v3-*`); fonts from `next/font/google` in `app/layout.tsx`; every link into the app comes from `APP_LINKS` in `lib/site.ts`. Progress: `V3_PROGRESS.md`. No prices, no "free", no customers or metrics; all numbers are sample data for a fictional company.

## Design system (v2, being replaced page by page)

- Colours: `app/site-v3.css` (`--v3-*`, website v3). The product console's v2 tokens are in `docs/design/product-tokens-v2.css`, not loaded by the website.
- Spec: `../docs/design/DESIGN_SYSTEM.md` (colour and contrast, type scale, spacing, status families, stage labels, states).

## Links and settings

Every link into the app comes from `APP_LINKS` in `lib/site.ts` (`https://app.clearlineconnect.org`: sign-in, sign-up, the public demo, the read-only `/v1` API and its OpenAPI description).

Environment overrides (all optional, must be `https://`):

- `NEXT_PUBLIC_SITE_URL`: canonical site origin for metadata, sitemap and robots.
- `NEXT_PUBLIC_BOOKING_URL`: booking page. Until set, Contact says "Booking link pending".
- `NEXT_PUBLIC_FORMSPREE_ID`: only when a Formspree form is configured and tested. Without it no form is rendered; the site shows the founder's email instead and never claims a message was sent.

Tests fail if an app or demo host is hard-coded outside `lib/site.ts`.

## Checks

```sh
npm install
npm test            # content, claims and link-constant assertions (node --test)
npx tsc --noEmit
npx next build      # writes out/
```

`next start` does not serve an `output: "export"` build. To preview, serve `out/` with any static server, e.g. `npx serve out -l 3310`.

## Content rules

- Stage labels only: Working synthetic engine · Illustrative UI · In development · No third-party integration. Never "live", "production" or "enterprise-ready".
- Every amount, address and invoice on the site is sample data for a fictional company (Kestrelbay), and says so.
- No customers, logos, testimonials, metrics, team or investors. `public/` holds only the founder's real photo.
- Contact: the founder's verified email. Never ask for payment records.
