import { PRIVACY_PATH, TERMS_PATH } from "@/lib/clearline/legal";
import { legalLinksShown } from "@/server/legal-links";
import x from "./screens.module.css";

/**
 * v1/self-serve part 4: the small "Terms (draft) · Privacy (draft)" line under every Control screen (sign-in and the
 * other signed-out screens, the Control app, the merchant workspace, the platform console, Security). Rendered once, by
 * the Control root layout (src/app/control/layout.tsx). Nothing at all is rendered unless legalLinksShown().
 */
export function LegalFooter() {
  if (!legalLinksShown()) return null;
  return (
    <div className={x.legalFoot} data-testid="legal-footer">
      <nav aria-label="Legal">
        <a href={TERMS_PATH}>Terms (draft)</a>
        <span aria-hidden="true"> · </span>
        <a href={PRIVACY_PATH}>Privacy (draft)</a>
      </nav>
    </div>
  );
}
