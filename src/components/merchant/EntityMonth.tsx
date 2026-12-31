import type { EntitySummary } from "@/server/merchant-ui";
import s from "@/components/control/control.module.css";
import m from "./merchant.module.css";

/** A plain GET form choosing an entity and a month (works without JavaScript; full page load). */
export function EntityMonthForm({ action, entities, entity, month, label, hidden, compact }: { action: string; entities: EntitySummary[]; entity: EntitySummary; month: string; label: string; hidden?: Record<string, string>; compact?: boolean }) {
  const months = [...new Set(entities.flatMap((e) => e.months))].sort();
  const monthList = months.includes(month) ? months : [...months, month].sort();
  // B345 (mockup 01-overview-dark: "1 Nov – 30 Nov 2026 ▾ · All entities ▾" as small pills in the title row): the same
  // plain GET form as pills of one height, its labels visible, and a quiet "Show" pill (B332); still no JavaScript needed
  if (compact) return (
    <form className={m.emPills} method="get" action={action} aria-label={label} data-testid="entity-month-pills">
      {Object.entries(hidden ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <div className={m.txChip}><label htmlFor="em-month">Month</label>
        <select id="em-month" name="month" defaultValue={month}>{monthList.map((x) => <option key={x} value={x}>{monthRangeLabel(x)}</option>)}</select></div>
      <div className={m.txChip}><label htmlFor="em-entity">Entity</label>
        <select id="em-entity" name="entity" defaultValue={entity.id}>{entities.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.id}, {e.currency})</option>)}</select></div>
      <button type="submit" className={`${s.button} ${m.txApply}`}>Show</button>
    </form>
  );
  return (
    <form className={m.filters} method="get" action={action} aria-label={label}>
      {Object.entries(hidden ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <div className={s.field}>
        <label className={s.label} htmlFor="em-entity">Entity</label>
        <select className={s.select} id="em-entity" name="entity" defaultValue={entity.id}>{entities.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.id}, {e.currency})</option>)}</select>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="em-month">Month</label>
        <select className={s.select} id="em-month" name="month" defaultValue={month}>{monthList.map((x) => <option key={x} value={x}>{x}</option>)}</select>
      </div>
      <div><button type="submit" className={s.button}>Show</button></div>
    </form>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * B351 (mockup 01-overview-dark: "1 Nov – 30 Nov 2026 ▾"): a month written YYYY-MM as the date range it covers,
 * first to last calendar day ("2026-02" → "1 Feb – 28 Feb 2026", leap years counted). The form still sends YYYY-MM,
 * so links and bookmarks keep working. Anything not YYYY-MM is shown as it is.
 */
export function monthRangeLabel(month: string): string {
  const mm = /^(\d{4})-(\d{2})$/.exec(month);
  if (!mm) return month;
  const year = Number(mm[1]), index = Number(mm[2]) - 1;
  if (index < 0 || index > 11) return month;
  const last = new Date(Date.UTC(year, index + 1, 0)).getUTCDate();
  return `1 ${MONTHS[index]} – ${last} ${MONTHS[index]} ${year}`;
}

/** The selected entity and month from the query, defaulting to the first entity and its latest month with data. */
export function pickEntityMonth(entities: EntitySummary[], entityParam?: string, monthParam?: string) {
  const entity = entities.find((e) => e.id === entityParam) ?? entities[0];
  if (!entity) return null;
  const month = monthParam && /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : entity.months.at(-1) ?? new Date().toISOString().slice(0, 7);
  return { entity, month };
}
