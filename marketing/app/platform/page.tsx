import { Moved, movedMeta } from "@/components/V3Page";

/* Retired in website v3 (22 Dec 2026). Kept so old links land on the right part of the homepage. */
export const metadata = movedMeta("Platform has moved", "/#product");

export default function Page() {
  return <Moved to="/#product" label="See the product">What Clearline does is now on the homepage.</Moved>;
}
