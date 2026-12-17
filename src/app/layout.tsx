import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "../styles/azure-tokens.css";
import "./globals.css";
import { Shell } from "@/components/Shell";
import { searchIndex } from "@/lib/view";
import { loadWorkspace } from "@/lib/workspace/live";
import { DEMO_ACTOR, isDemoMode } from "@/lib/mode";
import { DEMO_BUSINESS } from "@/lib/requests/demo";
import { THEME_BOOT_SCRIPT, THEME_COOKIE, parseTheme } from "@/lib/theme";

/** Customer-preview deployments show only the Clearline console; nothing from the legacy app. */
const isCustomerPreview = () => process.env.CLEARLINE_CUSTOMER_PREVIEW === "1";

export async function generateMetadata(): Promise<Metadata> {
  // QA residual R1: a 404 in the customer preview carries a neutral Clearline title, never the legacy app's.
  if (isCustomerPreview()) return { title: "Not found — Clearline", description: "Clearline test-mode preview." };
  return {
    title: process.env.CLEARLINE_FUNDING_ONLY === "1" ? "Clearline Funding Desk" : isDemoMode() ? "Stablecoin payment requests · Demo" : "Investigation desk",
    description: process.env.CLEARLINE_FUNDING_ONLY === "1" ? "Review advances and track what is still owed." : "Get paid in stablecoins without the mess (prototype)",
  };
}

// Applies the saved theme before first paint so dark mode never flashes light.
const themeScript = `try{var t=localStorage.getItem("desk.theme");if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The mentor demo is an entirely synthetic standalone UI, not the
  // authenticated provider workspace and not the legacy stablecoin shell.
  const requestHeaders = await headers();
  const isMentorDemo = requestHeaders.get("x-clearline-mentor-demo-route") === "1";
  // QA residual R1: in the customer preview every page, including a 404, skips the legacy shell.
  if (isMentorDemo || isCustomerPreview()) {
    // v1 design-fluid: Clearline Control's theme. The cookie sets data-theme on the server (no flash); with no stored
    // choice, the inline script (the request's CSP nonce) applies localStorage or prefers-color-scheme before first paint.
    if (requestHeaders.get("x-clearline-control-theme") === "1") {
      const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
      return (
        <html lang="en" suppressHydrationWarning {...(theme ? { "data-theme": theme } : {})}>
          <head>{theme ? null : <script nonce={requestHeaders.get("x-nonce") ?? undefined} dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />}</head>
          <body>{children}</body>
        </html>
      );
    }
    return <html lang="en"><body>{children}</body></html>;
  }
  if (process.env.CLEARLINE_FUNDING_ONLY === "1") return <html lang="en"><body>{children}</body></html>;
  // The sidebar must not call uploaded data "fabricated" (real-data test, 24 Oct 2026).
  const demoMode = isDemoMode();
  const { data } = await loadWorkspace();
  const workspace = demoMode
    ? { name: DEMO_BUSINESS, badge: "Demo data", title: "A fictional business. Every customer, message, address and transaction here is demo data, and the transfers are simulated." }
    : process.env.OFFLINE_REPLAY_DIR
    ? { name: "Replay mode", badge: "Recorded chain data", title: "Offline: chain answers are recorded real responses (24–25 Oct 2026), not live lookups. Files A and B are the uploaded files." }
    : data.demo || (!data.fileA && !data.fileB)
    ? { name: "Workspace", badge: "Sample deposit cases", title: "The deposit cases in the queue are fabricated samples. Payment requests carry their own label: demo ones say so on every page." }
    : { name: "Your workspace", badge: "Uploaded files", title: "Chain data is looked up live. Files A and B are the files uploaded in Settings → Data. The sample cases in the queue stay fabricated." };
  return (
    <html lang="en" suppressHydrationWarning {...(demoMode ? { "data-demo-actor": DEMO_ACTOR } : {})}>
      <head>
        {/* R2: the per-request nonce from the middleware's Content-Security-Policy (no 'unsafe-inline'). */}
        <script nonce={requestHeaders.get("x-nonce") ?? undefined} dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <Shell index={demoMode ? [] : searchIndex()} workspace={workspace} demoMode={demoMode}>{children}</Shell>
      </body>
    </html>
  );
}
