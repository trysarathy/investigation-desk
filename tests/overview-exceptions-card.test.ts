/**
 * B411 (mockup 01-overview-dark, "Exceptions by type"): the head's link reads "View queue →", and the Oldest column is
 * a short left-aligned age in the secondary text (design source `<th>Oldest</th>` and `<td class="sub">1 d</td>`),
 * where the page had it right-aligned in code type and full ink like the Open and Value figures.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.join(__dirname, "..");
const page = readFileSync(path.join(ROOT, "src/app/control/merchant/overview/page.tsx"), "utf8");
const css = readFileSync(path.join(ROOT, "src/components/merchant/overview.module.css"), "utf8");

describe("Overview Exceptions by type card, as mockup 01", () => {
  it("links the queue as \"View queue →\", the arrow hidden from screen readers", () => {
    expect(page).toContain('View queue<span aria-hidden="true"> →</span></a>');
  });
  it("heads Oldest left-aligned and shows it in the secondary text, not as a code-type figure", () => {
    expect(page).toContain('<th scope="col">Oldest</th>');
    expect(page).not.toContain('className={o.num}>Oldest</th>');
    const cell = page.match(/<td className=\{o\.age\} data-testid="overview-exception-oldest">[^\n]*<\/td>/);
    expect(cell?.[0]).toBeTruthy();
    expect(cell?.[0]).not.toContain("<Mono>");
    const rule = css.match(/\n\.age \{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toContain("color: var(--cl-muted)");
    expect(rule).toContain("font-size: 12px");
    expect(rule).toContain("white-space: nowrap");
    expect(rule).not.toContain("text-align: right");
  });
});
