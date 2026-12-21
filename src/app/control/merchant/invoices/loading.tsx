import { PageSkeleton } from "@/components/ui/Skeleton";

/** Shaped like the invoice list: a title and its table. */
export default function Loading() {
  return <PageSkeleton label="Loading invoices…" rows={12} />;
}
