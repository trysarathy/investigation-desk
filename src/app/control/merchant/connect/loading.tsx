import { PageSkeleton } from "@/components/ui/Skeleton";

/** Shaped like Integrations: a title and its tables. */
export default function Loading() {
  return <PageSkeleton label="Loading integrations…" rows={10} />;
}
