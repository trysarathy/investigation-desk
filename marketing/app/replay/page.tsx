import { Moved, movedMeta } from "@/components/V3Page";

/* Retired in website v3 (22 Dec 2026). Kept so old links land on the right part of the homepage. */
export const metadata = movedMeta("The customer trial has moved", "/#early-access");

export default function Page() {
  return <Moved to="/#early-access" label="Try it with us">Clearline is in demo. How to try it with us is now on the homepage.</Moved>;
}
