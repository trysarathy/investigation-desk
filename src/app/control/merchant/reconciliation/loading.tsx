import { PageSkeleton } from "@/components/ui/Skeleton";

/** Shaped like the workbench: a title and its tables. */
export default function Loading() {
  return <PageSkeleton label="Loading the reconciliation workbench…" rows={8} />;
}
