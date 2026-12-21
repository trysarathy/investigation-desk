import { PageSkeleton } from "@/components/ui/Skeleton";

/** Shaped like the key list: a title and its table. */
export default function Loading() {
  return <PageSkeleton label="Loading developer settings…" rows={4} />;
}
