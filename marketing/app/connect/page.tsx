import { Moved, movedMeta } from "@/components/V3Page";

/* Retired in website v3 (22 Dec 2026). Kept so old links land on the right part of the homepage. */
export const metadata = movedMeta("Connect has moved", "/#how");

export default function Page() {
  return <Moved to="/#how" label="See how it works">How Clearline connects to wallets and accounting is now on the homepage.</Moved>;
}
