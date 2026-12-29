import type { Metadata, Viewport } from "next";
import { Instrument_Serif, Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import "./site-v3.css";
import "./pages-v3.css";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { SITE_URL } from "@/lib/site";

// Website v3 fonts (docs/design/website-v3/README.md), self-hosted by next/font at build time.
const serif = Instrument_Serif({ subsets: ["latin"], weight: "400", style: ["normal", "italic"], variable: "--font-serif", display: "swap" });
const inter = Inter({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-inter", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-mono", display: "swap" });

const description = "Clearline matches each USDC and USDT payment to the invoice it paid, explains every difference in plain English, and prepares the entries for your books. Read-only. Never holds keys. Never moves money.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "Clearline | Every stablecoin payment, accounted for.", template: "%s | Clearline" },
  description,
  applicationName: "Clearline",
  robots: { index: true, follow: true },
  alternates: { canonical: "/" },
  openGraph: {
    type: "website", siteName: "Clearline", url: "/", title: "Clearline | Every stablecoin payment, accounted for.", description,
    images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Clearline. Every stablecoin payment, accounted for." }],
  },
  twitter: { card: "summary_large_image", title: "Clearline | Every stablecoin payment, accounted for.", description, images: ["/opengraph-image"] },
};
export const viewport: Viewport = { themeColor: "#060709", width: "device-width", initialScale: 1 };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-SG" className={`${serif.variable} ${inter.variable} ${mono.variable}`}>
      <body>
        <a href="#main" className="skip-link">Skip to content</a>
        <Header />
        {children}
        <Footer />
      </body>
    </html>
  );
}
