import { ImageResponse } from "next/og";
export const dynamic = "force-static";
export const alt = "Clearline. Every stablecoin payment, accounted for.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
/* Website v3 tokens (docs/design/website-v3/README.md): black #060709, warm white #F4F1EA, muted #8B9099,
   amber #FFB020, line #262A31. ImageResponse cannot read CSS variables, so the hex values are repeated here.
   No blue, no green, no gradients, no glows. The card uses the renderer's built-in font (Instrument Serif is not
   loaded here, so the build fetches no font files); the site itself uses Instrument Serif. */
export default function Image() {
  return new ImageResponse(
    <div style={{ display: "flex", width: "100%", height: "100%", background: "#060709", color: "#F4F1EA", padding: "64px 72px", flexDirection: "column", justifyContent: "space-between", fontFamily: "serif" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 16, fontFamily: "sans-serif" }}>
        <div style={{ width: 40, height: 40, borderRadius: 10, border: "3px solid #F4F1EA", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div style={{ width: 22, height: 3, background: "#FFB020" }} />
        </div>
        <div style={{ display: "flex", fontSize: 30, fontWeight: 600, letterSpacing: -0.5 }}>Clearline</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <div style={{ display: "flex", flexDirection: "column", fontSize: 76, letterSpacing: -2, lineHeight: 1.02 }}>
          <span>Every stablecoin payment,</span><span style={{ color: "#FFB020", fontStyle: "italic" }}>accounted for.</span>
        </div>
        <div style={{ color: "#8B9099", fontSize: 26, fontFamily: "sans-serif", maxWidth: 940 }}>Matches each USDC and USDT payment to the invoice it paid, and explains every difference.</div>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", borderTop: "1px solid #262A31", paddingTop: 18, color: "#8B9099", fontSize: 18, fontFamily: "sans-serif" }}>
        <span>Read-only · In demo, with sample data for a fictional company</span><span>Singapore</span>
      </div>
    </div>,
    size,
  );
}
