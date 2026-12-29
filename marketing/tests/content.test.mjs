import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = p => fs.readFileSync(path.join(root, p), "utf8");
const walk = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(d =>
  d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]);
const sources = [...walk("app"), ...walk("components"), ...walk("lib")].filter(f => /\.(tsx?|css)$/.test(f));
const copySources = sources.filter(f => /\.tsx?$/.test(f));

const PAGES = {
  "/": "app/page.tsx", "/developers": "app/developers/page.tsx", "/about": "app/about/page.tsx", "/contact": "app/contact/page.tsx",
  "/privacy": "app/privacy/page.tsx", "/security": "app/security/page.tsx",
};
// v2 pages retired in website v3 (22 Dec 2026), and where each now sends the visitor.
const RETIRED = {
  "/platform": "/#product", "/connect": "/#how", "/control": "/#product", "/use-cases": "/#resolve",
  "/onchain": "/#how", "/trial": "/#early-access", "/replay": "/#early-access",
};

test("every required page exists and is listed in ROUTES (nav/sitemap source)", () => {
  const site = read("lib/site.ts");
  for (const [route, file] of Object.entries(PAGES)) {
    assert.ok(fs.existsSync(path.join(root, file)), file + " missing");
    assert.ok(site.includes(`path: "${route}"`), route + " missing from ROUTES");
  }
});

test("retired v2 pages still build, send the visitor to the right homepage section, and are not indexed or in the sitemap", () => {
  const site = read("lib/site.ts");
  const retired = Object.fromEntries([...site.slice(site.indexOf("export const RETIRED")).matchAll(/"(\/[a-z-]+)": "([^"]+)"/g)].map(m => [m[1], m[2]]));
  assert.deepEqual(retired, RETIRED);
  const routes = ROUTE_PATHS();
  for (const [route, to] of Object.entries(RETIRED)) {
    const s = read("app" + route + "/page.tsx");
    assert.match(s, /<Moved to="([^"]+)"/, route);
    assert.equal(s.match(/<Moved to="([^"]+)"/)[1], to, route + " goes to " + to);
    assert.ok(s.includes(`movedMeta("`) && s.includes(`", "${to}")`), route + " metadata");
    assert.equal(routes.includes(route), false, route + " is still in ROUTES (sitemap)");
    assert.ok(read("app/page.tsx").includes(`id="${to.slice(2)}"`), to + " is not a homepage section");
  }
  const moved = read("components/V3Page.tsx");
  assert.match(moved, /<meta httpEquiv="refresh" content=\{"0; url=" \+ to\} \/>/);
  assert.match(moved, /robots: \{ index: false, follow: true \}/);
  assert.match(moved, /data-cta="main"/);
  for (const f of copySources) assert.equal(/href="\/(platform|connect|control|use-cases|onchain|trial|replay)\b/.test(read(f)), false, f + " links to a retired page");
});

test("every page exports metadata built with pageMeta (title, description, Open Graph)", () => {
  for (const file of Object.values(PAGES)) assert.match(read(file), /export const metadata = pageMeta\(/, file);
  assert.match(read("lib/meta.ts"), /openGraph/);
  assert.match(read("app/sitemap.ts"), /ROUTES/);
  assert.match(read("app/robots.ts"), /sitemap\.xml/);
});

test("every page has a main landmark and exactly one marked main CTA", () => {
  for (const file of Object.values(PAGES)) {
    const s = read(file);
    assert.match(s, /<main id="main"[ >]/, file);
    const marked = (s.match(/<ButtonLink[^>]*\smain>/g) || []).length + (s.match(/data-cta="main"/g) || []).length; // v2 ButtonLink main, or a v3 button with data-cta="main"
    assert.equal(marked, 1, file + " must mark exactly one main CTA");
  }
});

test("no banned stage words in copy: live, production, production-ready, enterprise-ready", () => {
  for (const f of copySources) {
    const s = read(f).replace(/aria-live="[a-z]+"/g, "").replace(/not a shared production ledger/gi, "").replace(/\blive demo\b/gi, ""); // the engine's own negative disclaimer, and "live demo" (founder-approved v3 copy, 22 Dec 2026), are allowed
    for (const re of [/\blive\b/i, /\bproduction\b/i, /production-ready/i, /enterprise-ready/i])
      assert.equal(re.test(s), false, f + " contains " + re);
  }
});

test("no invented endorsement, traction, fake metrics or logos", () => {
  const phrases = ["trusted by", "our customers include", "testimonial", "case study", "as seen in", "ai-powered", "audit-ready", "guaranteed", "real-time", "fully automated", "backed by"];
  for (const f of copySources) {
    const s = read(f).toLowerCase();
    for (const p of phrases) assert.equal(s.includes(p), false, f + " contains " + p);
    assert.equal(/\d+(\.\d+)?\s?%/.test(read(f).replace(/width:\s*"100%"|height:\s*"100%"/g, "").replace(/MATCHED · 98%|(width|height|y)="\d+%"/g, "")), false, f + " contains a percentage figure");
    const imgs = [...read(f).matchAll(/<img[^>]*src=\{?"([^"]+)"/g)].map(m => m[1]);
    for (const src of imgs) assert.equal(src, "/founder.jpg", f + " uses image " + src);
  }
  assert.deepEqual(fs.readdirSync(path.join(root, "public")).filter(f => !f.startsWith(".")), ["founder.jpg"], "only the founder photo is a public asset");
});

test("no app or demo host is hard-coded outside lib/site.ts", () => {
  for (const f of sources.filter(f => f !== path.join("lib", "site.ts"))) {
    const s = read(f);
    assert.equal(/clearline-customer-trial|vercel\.app|sarathyv2|investigation-desk-git/.test(s), false, f + " hard-codes a demo host");
  }
  for (const f of ["README.md"]) assert.equal(/sarathyv2|investigation-desk-git|clearline-customer-trial/.test(read(f)), false, f + " has a stale demo URL");
  // The v2 sandbox constants went with the v2 pages (22 Dec 2026).
  assert.equal(/PRODUCT_DEMO_URL|TRIAL_URL|REPLAY_URL|SOFTWARE_URL|API_DOCS_URL|OPENAPI_URL|FUNDING_DESK_URL/.test(read("lib/site.ts")), false);
  // Pages link to the app only through APP_LINKS.
  for (const f of copySources) {
    const hrefs = [...read(f).matchAll(/href="(https?:[^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(hrefs, [], f + " has a literal external href");
  }
});

test("founder email and honest contact path are present", () => {
  assert.match(read("lib/site.ts"), /EMAIL = "aashmiin\.k\.2025@accountancy\.smu\.edu\.sg"/);
  const contact = read("app/contact/page.tsx");
  assert.match(contact, /Booking link pending/);
  assert.match(contact, /mailto\(/);
  const form = read("components/ContactForm.tsx");
  assert.match(read("lib/site.ts"), /FORMSPREE_ID !== "FORM_ID"/); // the placeholder ID never enables the form (moved from ContactForm, 22 Dec)
  assert.match(form, /if \(!FORM_ENABLED\) return <EmailPanel \/>/, "no form is shown unless Formspree is configured");
});

test("founder facts match the brief and invent nothing", () => {
  const about = read("app/about/page.tsx");
  assert.match(about, /Aashmiin Kaur/);
  assert.match(about, /Singapore Management University/);
  assert.match(about, /second major in Finance/);
  assert.match(about, /src="\/founder\.jpg"/);
  assert.match(about, /Customers, partners or investors/);
});

test("pre-engine status names are gone everywhere", () => {
  const files = [...sources, "../docs/design/DESIGN_SYSTEM.md", "README.md"];
  for (const f of files) {
    const s = fs.readFileSync(path.resolve(root, f), "utf8");
    for (const re of [/settlement_evidence_verified/, /\bunreconciled\b/, /\breconciled\b/, /st-evidence/, /EvidenceStatus/, /\bev-(none|provider)/])
      assert.equal(re.test(s), false, f + " still contains " + re);
  }
  // The old fictional reconciliation line from the legacy prototype must not reappear.
  for (const f of copySources) assert.equal(/INV-2026-008|SGD 148\.93/.test(read(f)), false, f);
});

test("Developers page documents the app's read-only /v1 API as it exists (v1/integrated src/lib/clearline/api-v1)", () => {
  const dev = read("app/developers/page.tsx"), site = read("lib/site.ts");
  assert.match(site, /apiBase: APP_URL \+ "\/api\/control\/v1"/);
  assert.match(site, /openapi: APP_URL \+ "\/api\/control\/v1\/openapi\.json"/);
  assert.match(dev, /APP_LINKS\.apiBase/); assert.match(dev, /href=\{APP_LINKS\.openapi\}/);
  for (const t of ["/transfers", "/matches", "/exceptions", "transfers:read", "matches:read", "exceptions:read", "next_cursor", "Retry-After",
    "payment.matched", "exception.created", "Clearline-Signature", "HMAC-SHA256", "matched_with_difference"]) assert.ok(dev.includes(t), t);
  assert.match(dev, /No endpoint moves funds, approves a match or changes the books/);
  assert.match(dev, /never an amount, an address, a name or a note/);
  assert.match(dev, /Kestrelbay/); assert.match(dev, /fictional/);
  // Not built yet, said plainly (PROGRESS.md M5 "Left").
  for (const t of ["sync.completed", "a person makes by hand", "Send again"]) assert.ok(dev.includes(t), t);
  // The v2 sandbox engine API (another product) is no longer described here.
  assert.equal(/api\/clearline\/test|cl_test_demo|PRODUCT_DEMO_URL|OPENAPI_URL/.test(dev), false);
  // confidence is a stated rule (high / medium / low), not a probability.
  assert.equal(/confidence:\s*0\.\d/.test(dev), false);
});

test("Funding Desk is never described as unlinked or a shared ledger", () => {
  const all = copySources.map(read).join("\n");
  assert.equal(/not yet linked to Connect|does not share records with Connect|not yet share persisted records/.test(all), false);
});


// The v2 tokens are the product console's palette (navy/blue), kept verbatim for the app's copy; the website (v3) no longer loads them.
const PRODUCT_TOKENS = "../docs/design/product-tokens-v2.css";
test("product tokens are kept for the console, and the website does not load them", () => {
  const tokens = read(PRODUCT_TOKENS);
  for (const hex of ["#101827", "#376BEB", "#FFFFFF", "#F8FAFC", "#DCE7FF", "#64748B", "#17212D"]) assert.ok(tokens.includes(hex), hex);
  assert.equal(fs.existsSync(path.join(root, "app/tokens.css")), false, "app/tokens.css is back in the website");
  assert.equal(/tokens\.css/.test(read("app/layout.tsx")), false, "layout imports the v2 tokens");
  for (const f of sources) assert.equal(/--cl-/.test(read(f)), false, f + " uses or defines a v2 --cl-* token");
  assert.equal(/colors:/.test(read("tailwind.config.ts")), false, "tailwind config defines colours");
  assert.ok(fs.existsSync(path.resolve(root, "../docs/design/DESIGN_SYSTEM.md")), "DESIGN_SYSTEM.md missing");
});

test("default title, description and share-card alt use the v3 headline, not the v2 line or 'sandbox'", () => {
  for (const f of ["app/layout.tsx", "lib/meta.ts"]) {
    const s = read(f);
    assert.equal(/One clear answer|Context gets lost|sandbox/.test(s), false, f);
    assert.match(s, /Every stablecoin payment, accounted for\./, f);
  }
});


test("no page links the retired unversioned sandbox endpoints", () => {
  for (const f of copySources) {
    const s = read(f);
    for (const m of s.matchAll(/api\/clearline\/test(\/[A-Za-z0-9_-]+)?/g)) assert.equal(m[1], "/v1", f + " references a retired endpoint: " + m[0]);
  }
});


test("built output (if present) has the email, metadata and no stale hosts", { skip: !fs.existsSync(path.join(root, "out")) }, () => {
  const pages = ["index.html", "developers.html", "security.html", "about.html", "contact.html", "privacy.html"];
  for (const p of pages) {
    const f = path.join(root, "out", p);
    assert.ok(fs.existsSync(f), p + " not built");
    const html = fs.readFileSync(f, "utf8");
    assert.match(html, /<meta property="og:title"/, p);
    assert.match(html, /<meta name="description"/, p);
    assert.match(html, /aashmiin\.k\.2025@accountancy\.smu\.edu\.sg/, p + " lacks founder email");
    assert.equal(/sarathyv2|investigation-desk-git/.test(html), false, p);
  }
  for (const [route, to] of Object.entries(RETIRED)) {
    const html = fs.readFileSync(path.join(root, "out", route.slice(1) + ".html"), "utf8");
    assert.ok(html.includes(`<meta http-equiv="refresh" content="0; url=${to}"/>`), route + " has no refresh to " + to);
    assert.match(html, /<meta name="robots" content="noindex, follow"\/>/, route + " is indexable");
  }
  const sitemap = fs.readFileSync(path.join(root, "out", "sitemap.xml"), "utf8");
  for (const route of Object.keys(RETIRED)) assert.equal(sitemap.includes(route + "<"), false, route + " is in the sitemap");
});

// Founder-approved facts and terms (13 Nov 2026).
import { readFileSync as _rf } from "node:fs";
test("founder-approved about and privacy wording", () => {
  const about = _rf(new URL("../app/about/page.tsx", import.meta.url), "utf8");
  assert.match(about, /19/); assert.match(about, /second year of Accountancy at Singapore Management University/);
  assert.match(about, /second major in Finance/);
  const privacy = _rf(new URL("../app/privacy/page.tsx", import.meta.url), "utf8");
  assert.match(privacy, /provisional notice/); assert.match(privacy, /hosted on Vercel/);
  assert.match(privacy, /does not claim compliance/); assert.match(privacy, /confidential financial data is disabled/);
  assert.match(privacy, /we agree the scope and how the data is handled, in writing, before anything is shared/);
});


// ---- v2 brand: Midnight & Electric Blue (13 Nov 2026) ----
const hexL = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const x = hexL(a), y = hexL(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const tokenValue = name => { const m = read(PRODUCT_TOKENS).match(new RegExp("--cl-" + name + ":\\s*(#[0-9A-Fa-f]{6})")); assert.ok(m, "token --cl-" + name + " missing"); return m[1].toUpperCase(); };

test("palette: the seven approved colours are the brand tokens, with the console roles defined", () => {
  const want = { midnight: "#101827", blue: "#376BEB", white: "#FFFFFF", canvas: "#F8FAFC", ice: "#DCE7FF", slate: "#64748B", text: "#17212D" };
  for (const [k, v] of Object.entries(want)) assert.equal(tokenValue(k), v, k);
  const tokens = read(PRODUCT_TOKENS);
  for (const role of ["--cl-page", "--cl-surface", "--cl-selected", "--cl-action", "--cl-link", "--cl-nav-bg", "--cl-text-secondary"]) assert.ok(tokens.includes(role + ":"), role);
  assert.match(tokens, /copies THIS FILE VERBATIM from\s+\* marketing\/app\/tokens\.css/);
  const doc = read("../docs/design/DESIGN_SYSTEM.md");
  assert.match(doc, /v2\.0 "Midnight & Electric Blue"/);
  assert.match(doc, /\*\*Superseded:\*\*.*orange-red.*green brand direction/);
});

test("old palette hexes are gone from site code", () => {
  const files = [...sources, "app/icon.svg", "tailwind.config.ts", "README.md", ...walk("tests").filter(f => !f.endsWith("content.test.mjs"))];
  for (const f of files) {
    const s = read(f).toUpperCase();
    for (const hex of ["#D04B31", "#A93A24", "#B33D28", "#F5F1E8", "#F08A6E", "#E6EDF0"]) assert.equal(s.includes(hex), false, f + " still uses " + hex);
  }
  for (const v of ["--cl-ivory", "--cl-signal", "--cl-bluegrey", "--cl-ink"]) for (const f of sources) assert.equal(read(f).includes(v + ")") || read(f).includes(v + ":"), false, f + " uses retired token " + v);
});

test("no raw colours outside the token file (OG image excepted: it cannot read CSS variables)", () => {
  for (const f of sources.filter(f => !f.endsWith("site-v3.css") && !f.endsWith("opengraph-image.tsx") && !f.endsWith("layout.tsx")))
    assert.equal(/#[0-9A-Fa-f]{6}\b/.test(read(f).replace(/^\s*\/\/.*$/gm, "")), false, f + " has a raw hex colour; use a token");
});

test("contrast: every documented pairing is computed correctly, and allowed pairs meet WCAG", () => {
  const doc = read("../docs/design/DESIGN_SYSTEM.md");
  const rows = [...doc.matchAll(/^\| ([^|]*#[0-9A-F]{6}[^|]*) \| ([^|]+) \| ([\d.]+):1 \| ([^|]+) \| ([^|]+) \|$/gm)];
  assert.ok(rows.length >= 30, "contrast table has " + rows.length + " rows");
  const named = { White: "#FFFFFF", "Off-white": "#F8FAFC", Ice: "#DCE7FF", Midnight: "#101827", "Midnight-2": "#1A2436" };
  for (const [, fg, bg, documented, needs, result] of rows) {
    const f = fg.match(/#[0-9A-F]{6}/)[0];
    const b = (bg.match(/#[0-9A-F]{6}/) || [named[bg.trim()]])[0];
    assert.ok(b, "unknown background " + bg);
    const r = Math.floor(ratio(f, b) * 100) / 100;
    assert.equal(r.toFixed(2), documented, fg + " on " + bg);
    const need = parseFloat(needs);
    if (!Number.isNaN(need)) assert.equal(ratio(f, b) >= need ? "pass" : "**fail**", result.trim(), fg + " on " + bg);
  }
  // The pairs the brief names explicitly, and their accessible variants.
  for (const pair of ["Slate #64748B | Off-white", "Electric Blue #376BEB (text) | White", "Electric Blue #376BEB (text) | Midnight", "White (button label) | Electric Blue #376BEB", "Blue-text #2F5BD0 | Off-white", "Blue-on-midnight #8FB0FF | Midnight", "Slate-strong #4F5D73 | Ice"])
    assert.ok(doc.includes("| " + pair + " |"), "contrast row missing: " + pair);
  // Live checks on the token values the site actually uses for text.
  const T = tokenValue;
  assert.ok(ratio(T("on-midnight"), T("blue")) >= 4.5, "white on Electric Blue");
  assert.ok(ratio(T("blue-text"), T("canvas")) >= 4.5 && ratio(T("blue-text"), T("ice")) >= 4.5, "link blue");
  assert.ok(ratio(T("blue-on-midnight"), T("midnight")) >= 4.5, "blue on midnight");
  assert.ok(ratio(T("slate"), T("canvas")) >= 4.5 && ratio(T("slate-strong"), T("ice")) >= 4.5, "secondary text");
  assert.ok(ratio(T("on-midnight-muted"), T("midnight")) >= 4.5 && ratio(T("on-midnight-muted"), T("midnight-2")) >= 4.5, "muted on midnight");
  assert.ok(ratio(T("blue"), T("canvas")) < 4.5, "Electric Blue on canvas is documented as failing; keep it out of text");
  for (const t of ["success", "warning", "danger", "info", "neutral"]) {
    assert.ok(ratio(T(t), T(t + "-bg")) >= 4.5, t + " on tint"); assert.ok(ratio(T(t), "#FFFFFF") >= 4.5, t + " on white");
  }
  for (const [fg, bg] of [["focus", "white"], ["focus", "canvas"], ["focus", "ice"], ["focus-on-midnight", "midnight"], ["line-strong", "white"], ["line-strong", "canvas"], ["midnight-control", "midnight"]])
    assert.ok(ratio(T(fg), T(bg)) >= 3, fg + " on " + bg + " (non-text 3:1)");
  // Electric Blue is never used as a text colour in site CSS (only fills, borders and focus).
  const css = read("app/globals.css");
  assert.equal(/(^|[;{\s])color:\s*var\(--cl-(blue|action|focus)\)/m.test(css), false, "Electric Blue used as text colour");
});


test("homepage: the approved v3 mockup, word for word, sample data labelled", () => {
  const home = read("app/page.tsx");
  for (const t of [
    "Every stablecoin payment, <em>accounted for.</em>",
    "Read-only. Never holds keys. Never moves money.",
    "No account needed for the demo. It uses sample data for a fictional company.",
    "Kestrelbay Trading · due 30 Nov", "MATCHED · 98%",
    "From a wallet address to a <em>closed month.</em>",
    "Stablecoins settle in seconds. <em>Closing the books still takes days.</em>",
    "Four steps. <em>No keys, no spreadsheet.</em>", "Read-only, <em>by design.</em>", "An API your finance team <em>will trust.</em>",
    "We are in demo. <em>Try it with us.</em>", "Demo with us, <em>and tell us.</em>", "See your own wallet, <em>matched.</em>",
    "POSTS ONLY AFTER SIGN-OFF", "Nothing posts until a second person approves.", "`${BASE}/v1/matches`",
  ]) assert.ok(home.includes(t), "homepage lacks: " + t);
  for (const id of ["product", "resolve", "how", "security", "developers", "early-access"]) assert.ok(home.includes(`id="${id}"`), id);
  assert.equal((home.match(/\["0\d", "[^"]+", "[^"]+", "[^"]+", "(amber|coral|ink)", "[A-Z /]+"\]/g) || []).length, 9, "nine resolve cases");
  assert.equal(/<img|\.png|\.jpg/.test(home), false, "the hero is the coded match card, not a screenshot");
  assert.equal(/Xero automatically|posts? to Xero automatically/i.test(home), false, "never says Clearline posts to Xero automatically");
  assert.equal(/Polygon|Solana|Arbitrum|Optimism|BNB/.test(home), false, "no chains beyond the mockup's");
});

test("never claims a short payment is matched, verified or settled in full", () => {
  for (const f of copySources) assert.equal(/under-amount[^.]*\b(matched|verified|settled in full)\b/i.test(read(f)), false, f);
});


test("no banned claims (content-marketer list) in site copy", () => {
  for (const f of copySources) {
    const s = read(f).toLowerCase();
    for (const p of ["soc 2", "soc2", "compliant", "posts automatically", "integrates with", "zero errors", "zero false", "free trial", "for free", "bank-grade", "military-grade", "instant settlement", "seamless"]) assert.equal(s.includes(p), false, f + " contains " + p);
  }
});

test("internal links resolve to a built route or an in-page anchor", () => {
  const routes = new Set(ROUTE_PATHS());
  for (const f of copySources) {
    for (const m of read(f).matchAll(/href="(\/[^"#]*)(#[^"]*)?"/g)) assert.ok(routes.has(m[1] === "" ? "/" : m[1]), f + " links to unknown route " + m[1]);
  }
  for (const m of copySources.flatMap(f => [...read(f).matchAll(/href="\/#([a-z-]+)"/g)])) assert.ok(read("app/page.tsx").includes(`id="${m[1]}"`), "no homepage section #" + m[1]);
});
function ROUTE_PATHS() { return [...read("lib/site.ts").matchAll(/path: "([^"]+)"/g)].map(m => m[1]); }

test("security page says what is built and what is not, and claims no audit", () => {
  const sec = read("app/security/page.tsx");
  assert.match(sec, /Not built yet/);
  assert.match(sec, /Independent audit report: none/);
  assert.match(sec, /never holds money or keys/);
  assert.equal(/certified|bank-grade|military-grade|fully secure/i.test(sec), false, "security page overclaims");
});


// ---- Website v3 (approved by Aashmiin, 22 Dec 2026; docs/design/website-v3/ on design/website-v3-mockup) ----
test("v3: palette tokens are the approved hexes, and no blue, green or purple, gradient or glow is added", () => {
  const css = read("app/site-v3.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const home = read("app/home-v3.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.equal(/#[0-9A-Fa-f]{3,8}\b|rgba?\(/.test(home), false, "home-v3.css uses only --v3-* tokens");
  assert.equal(/gradient|box-shadow|text-shadow|drop-shadow/.test(home), false, "no gradients or glows on the homepage");
  const want = { black: "#060709", ink: "#0C0E12", line: "#1A1D23", line2: "#262A31", white: "#F4F1EA", muted: "#8B9099", amber: "#FFB020", coral: "#E5484D", paper: "#F4F1EA" };
  for (const [k, v] of Object.entries(want)) assert.match(css, new RegExp("--v3-" + k + ":\\s*" + v + "\\b"), k);
  const rootBlock = css.match(/:root \{([\s\S]*?)\n\}/)[1];
  assert.equal(/#[0-9A-Fa-f]{6}/.test(css.replace(rootBlock, "")), false, "raw hex outside the v3 :root block");
  assert.equal(/gradient|box-shadow|text-shadow|drop-shadow/.test(css), false, "no gradients or glows");
  for (const h of [...css.matchAll(/#([0-9A-Fa-f]{6})/g)].map(m => m[1])) {
    const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    if (max - min < 24) continue; // greys
    assert.ok(r === max, "#" + h + " is not a warm colour (blue, green or purple)");
  }
});

test("v3: text pairs meet WCAG AA, computed from the hexes", () => {
  const css = read("app/site-v3.css");
  const v = n => css.match(new RegExp("--v3-" + n + ":\\s*(#[0-9A-Fa-f]{6})"))[1];
  for (const [fg, bg] of [["white", "black"], ["muted", "black"], ["amber", "black"], ["coral", "black"], ["white", "ink"], ["muted", "ink"], ["amber-ink", "amber"], ["btn-white-ink", "white"], ["paper-ink", "paper"], ["paper-muted", "paper"],
    ["paper-eyebrow", "paper"], ["paper-em", "paper"], ["paper-body", "paper"], ["chip-amber", "chip-amber-bg"], ["chip-coral", "chip-coral-bg"], ["paper-ink", "chip-ink-bg"], ["code", "ink"], ["code-str", "ink"], ["amber", "ink"]])
    assert.ok(ratio(v(fg), v(bg)) >= 4.5, fg + " on " + bg + " is " + ratio(v(fg), v(bg)).toFixed(2));
});

test("v3: fonts come from next/font/google", () => {
  const layout = read("app/layout.tsx");
  assert.match(layout, /from "next\/font\/google"/);
  for (const f of ["Instrument_Serif", "Inter", "JetBrains_Mono"]) assert.match(layout, new RegExp("\\b" + f + "\\("), f);
  assert.equal(/@fontsource/.test(layout), false);
});

test("v3: header nav and every app link come from APP_LINKS in lib/site.ts", () => {
  const header = read("components/Header.tsx");
  for (const label of ["Product", "How it works", "Security", "Developers", "Early access"]) assert.match(header, new RegExp('label: "' + label + '"'), label);
  assert.match(header, />Sign in</); assert.match(header, />Get started</);
  assert.match(read("lib/site.ts"), /export const APP_URL = "https:\/\/app\.clearlineconnect\.org"/);
  assert.match(read("lib/site.ts"), /signIn: APP_URL \+ "\/control\/sign-in"/);
  for (const f of copySources.filter(f => f !== "lib/site.ts")) assert.equal(/app\.clearlineconnect\.org/.test(read(f)), false, f + " hard-codes an app URL");
});

test("v3: no prices and no 'free' anywhere on the site (founder, 22 Dec 2026: we are in demo)", () => {
  for (const f of copySources) {
    const s = read(f);
    assert.equal(/(US|S|SG)?\$\s?\d|\/\s?month|per month|\bpricing\b|\bprices?\b/i.test(s.replace(/\$\{/g, "").replace(/No pricing yet/, "")), false, f + " mentions a price"); // "No pricing yet" is the approved Early access label
    assert.equal(/\bfree\b/i.test(s.replace(/Free balance net of restricted amounts/, "")), false, f + " says free");
  }
});

test("v3: privacy and contact agree on whether a web form exists (FORM_ENABLED is not read from a client module)", () => {
  assert.match(read("lib/site.ts"), /export const FORM_ENABLED = /);
  for (const f of copySources) if (/^"use client"/.test(read(f))) assert.equal(/export const FORM_ENABLED/.test(read(f)), false, f + " exports FORM_ENABLED from a client module");
  const out = path.join(root, "out", "privacy.html");
  if (fs.existsSync(out) && !process.env.NEXT_PUBLIC_FORMSPREE_ID) assert.match(fs.readFileSync(out, "utf8"), /There is no web form on this site at the moment/);
});

test("v3: the share card and favicon use only the v3 palette (no v2 midnight or blue)", () => {
  const allowed = new Set(["#060709", "#F4F1EA", "#8B9099", "#FFB020", "#262A31"]);
  for (const f of ["app/opengraph-image.tsx", "app/icon.svg"]) {
    const hexes = [...read(f).replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/#[0-9A-Fa-f]{6}\b/g)].map(m => m[0].toUpperCase());
    assert.ok(hexes.length > 0, f);
    for (const h of hexes) assert.ok(allowed.has(h), f + " uses " + h);
    assert.equal(/gradient|boxShadow|textShadow/i.test(read(f).replace(/\/\*[\s\S]*?\*\//g, "")), false, f + " has a gradient or glow");
  }
  const og = read("app/opengraph-image.tsx");
  assert.match(og, /Every stablecoin payment,/); assert.match(og, /accounted for\./);
  assert.match(og, /sample data for a fictional company/);
});

// Item 3 (website v3): app links. Paths checked on v1/integrated src/app/control (23 Dec 2026):
// sign-in/create-account reads only `error` from the address, so the typed email is never sent; /control/demo is P1 #420.
test("every app link comes from one APP_LINKS constant with the app's real paths", () => {
  const site = read("lib/site.ts");
  assert.match(site, /export const APP_URL = "https:\/\/app\.clearlineconnect\.org";/);
  assert.match(site, /signIn: APP_URL \+ "\/control\/sign-in",/);
  assert.match(site, /signUp: APP_URL \+ "\/control\/sign-in\/create-account",/);
  assert.match(site, /demo: APP_URL \+ "\/control\/demo",/);
  for (const f of sources.filter(f => f !== path.join("lib", "site.ts")))
    assert.equal(/app\.clearlineconnect\.org/.test(read(f)), false, f + " hard-codes the app host");
});

test("work-email box and Create a workspace go to sign-up without sending the email; demo and contact links go where the brief says", () => {
  const home = read("app/page.tsx"), header = read("components/Header.tsx"), footer = read("components/Footer.tsx");
  const form = home.match(/<form className="h3-form"[^>]*>[\s\S]*?<\/form>/);
  assert.ok(form, "final CTA form");
  assert.match(form[0], /action=\{APP_LINKS\.signUp\} method="get"/);
  assert.equal(/\bname=/.test(form[0]), false, "the input has no name, so no email query parameter is sent");
  assert.match(form[0], /type="submit">Create a workspace</);
  assert.match(home, /href=\{APP_LINKS\.signUp\}>Create a workspace</);
  for (const m of home.matchAll(/href=\{APP_LINKS\.(\w+)\}[^>]*>Try the live demo/g)) assert.equal(m[1], "demo");
  assert.ok([...home.matchAll(/Try the live demo/g)].length >= 2);
  assert.match(home, /href="\/contact">Tell us what you need</);
  for (const s of [header, footer]) assert.match(s, /href=\{APP_LINKS\.signIn\}>Sign in</);
  assert.match(header, /href=\{APP_LINKS\.signUp\}>Get started</);
  for (const f of copySources) for (const m of read(f).matchAll(/<(?:a|Link)\b([^>]*)>\s*(?:Talk to the founder|Tell us what you need)/g))
    assert.match(m[1], /href="\/contact"/, f + ": founder / tell-us links go to the contact page");
});
