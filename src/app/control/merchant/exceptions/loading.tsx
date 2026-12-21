import { PageSkeleton } from "@/components/ui/Skeleton";

/** Shaped like the queue: a title and its table. */
export default function Loading() {
  return <PageSkeleton label="Loading exceptions…" rows={8} />;
}
