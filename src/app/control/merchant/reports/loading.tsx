import { PageSkeleton } from "@/components/ui/Skeleton";

/** Shaped like a report: a title and its table. */
export default function Loading() {
  return <PageSkeleton label="Loading reports…" rows={8} />;
}
