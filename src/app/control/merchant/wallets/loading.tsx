import { PageSkeleton } from "@/components/ui/Skeleton";

/** Shaped like the wallet list: a title and its table. */
export default function Loading() {
  return <PageSkeleton label="Loading wallets…" rows={6} />;
}
