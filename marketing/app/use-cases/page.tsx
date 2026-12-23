import { Moved, movedMeta } from "@/components/V3Page";

/* Retired in website v3 (22 Dec 2026). Kept so old links land on the right part of the homepage. */
export const metadata = movedMeta("Use cases have moved", "/#resolve");

export default function Page() {
  return <Moved to="/#resolve" label="See how it resolves the mess">The cases Clearline resolves are now on the homepage.</Moved>;
}
