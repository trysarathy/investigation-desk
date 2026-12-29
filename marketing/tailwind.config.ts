import type { Config } from "tailwindcss";
/* The website styles itself with plain CSS (site-v3.css, pages-v3.css, home-v3.css); Tailwind supplies only its reset. No colours here. */
export default {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: { sans: ["var(--font-inter)", "system-ui", "sans-serif"], mono: ["var(--font-mono)", "monospace"] },
    },
  },
  plugins: [],
} satisfies Config;
