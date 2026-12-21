import { PageSkeleton } from "@/components/ui/Skeleton";

/** Shaped like a settings tab: a title and one table. */
export default function Loading() {
  return <PageSkeleton label="Loading settings…" rows={6} />;
}
