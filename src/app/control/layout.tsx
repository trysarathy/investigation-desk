import type { Metadata } from "next";
import type { ReactNode } from "react";
import s from "@/components/control/control.module.css";
import { LegalFooter } from "@/components/control/LegalFooter";
import { controlDescription, environmentLabel } from "@/server/environment-notice";

// Every Control page is rendered per request (session, organisation and the CSP nonce are per request).
export const dynamic = "force-dynamic";

// Per request: a live pilot (CLEARLINE_PILOT_BANNER) never describes itself as staging (src/server/environment-notice.ts).
export function generateMetadata(): Metadata {
  return {
    title: { default: "Clearline Control", template: "%s · Clearline Control" },
    description: controlDescription(),
    robots: { index: false, follow: false },
  };
}

export default function ControlRootLayout({ children }: { children: ReactNode }) {
  return (
    <div className={s.root}>
      <aside className={s.staging} aria-label="Environment notice"><p className={s.stagingText} data-testid="staging-label">{environmentLabel()}</p></aside>
      {children}
      <LegalFooter />
    </div>
  );
}
