import { syncChipWords } from "@/lib/clearline/merchant/sync-view";
import o from "@/components/merchant/overview.module.css";

/**
 * B406 (mockup 06 Sync) and B415 (mockup 01 Connectors Status): a read status is a dot and one short word; the time of
 * a read, the date of a file or when a retry is due stays in the title and for screen readers.
 */
export function SyncChip({ status, tone, testId }: { status: string; tone: "ok" | "warn" | "neutral"; testId: string }) {
  const { short, rest } = syncChipWords(status);
  return <span className={`${tone === "ok" ? o.stOk : tone === "warn" ? o.stW : o.stN} ${o.stDotted}`} title={rest ? status : undefined} data-testid={testId}>
    <span className={o.stDot} aria-hidden="true" />{short}{rest ? <span className={o.sr}>{rest}</span> : null}</span>;
}
