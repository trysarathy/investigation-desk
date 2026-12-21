import { PageSkeleton } from "@/components/ui/Skeleton";

/** Shaped like the journal: a title and its table. */
export default function Loading() {
  return <PageSkeleton label="Loading the journal…" rows={12} />;
}
