import { PageSkeleton } from "@/components/ui/Skeleton";

/** Shaped like the request log: a title and its table. */
export default function Loading() {
  return <PageSkeleton label="Loading the API request log…" rows={4} />;
}
