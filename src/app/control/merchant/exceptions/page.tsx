import type { Metadata } from "next";
import { exceptionsView } from "@/server/merchant-ui";
import { merchantMember } from "@/server/merchant-page";
import { can } from "@/server/authz";
import { pageNow } from "@/server/demo-build";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import { Empty, age } from "@/components/merchant/ui";
import { ExceptionsQueue, ReviewQueue } from "@/components/merchant/exceptions-queue";
import { LiveRefresh } from "@/components/ui";
import { typeFilter, exceptionTypeLabel } from "@/lib/clearline/merchant/close-cockpit";
import { one } from "@/components/merchant/ui";

export const metadata: Metadata = { title: "Exceptions" };

export default async function ExceptionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ctx, shell } = await merchantMember();
  const sp = await searchParams;
  const v = await exceptionsView(ctx);
  const entity = one(sp.entity) ?? null;
  const type = one(sp.type) ?? null;
  const inEntity = entity ? v.exceptions.filter((e) => e.entityId === entity) : v.exceptions;
  const f = typeFilter(inEntity, type);
  const qs = (t: string | null) => { const q = new URLSearchParams(); if (entity) q.set("entity", entity); if (t) q.set("type", t); const x = q.toString(); return `/control/merchant/exceptions${x ? `?${x}` : ""}`; };
  const now = pageNow(shell.dataMode); // demo build: the demo clock for a demo organisation, so ages never drift
  return (
    <>
      <div className={m.titleRow}><h1 className={s.title}>Exceptions</h1><LiveRefresh /></div>
      <p className={s.lede}>Every open exception has an owner, a plain-English reason and a next step. Open one to assign it, add a note, attach evidence or propose a resolution for a second person to approve.</p>
      {can(ctx.role, "merchant_export") ? <p className={s.small}>Download: <a href="/api/control/merchant/exports/results?kind=exceptions" data-testid="export-exceptions-csv">open exceptions (CSV)</a> · <a href="/api/control/merchant/exports/results?kind=matched" data-testid="export-matched-csv">matched payments (CSV)</a></p> : null}
      <section className={s.section} aria-labelledby="open">
        <h2 className={s.h2} id="open">Open exceptions ({f.rows.length}{type ? ` of ${inEntity.length}` : ""})</h2>
        {f.chips.length > 1 || type || entity ? (
          <nav aria-label="Filter exceptions by type" data-testid="type-filter">
            <ul className={m.typeChips}>
              <li><a href={qs(null)} aria-current={type ? undefined : "page"} className={m.chip}>All types <span className="tabular-nums">{inEntity.length}</span></a></li>
              {f.chips.map((c) => <li key={c.type}><a href={qs(c.type)} aria-current={c.current ? "page" : undefined} className={m.chip}>{c.label} <span className="tabular-nums">{c.count}</span></a></li>)}
            </ul>
            {entity ? <p className={s.small}>Entity {entity} only. <a href={type ? `/control/merchant/exceptions?type=${encodeURIComponent(type)}` : "/control/merchant/exceptions"}>Show every entity</a>.</p> : null}
          </nav>
        ) : null}
        {f.rows.length === 0 ? <Empty>{type ? `No open exceptions of type “${exceptionTypeLabel(type)}”.` : `No open exceptions${shell.entities.length ? "" : " (no entities yet)"}.`}</Empty> : (
          <ExceptionsQueue rows={f.rows.map((e) => ({
            id: e.id, orderId: e.orderId, ownerRole: e.ownerRole, ownerName: e.ownerName, age: age(e.openedAt, now), openedAt: e.openedAt, reason: e.reason, nextStep: e.nextStep,
            evidenceCount: e.evidenceCount, noteCount: e.noteCount, status: e.status, pendingResolutionVersion: e.pendingResolutionVersion, typeLabel: exceptionTypeLabel(e.type), ownerUserId: e.ownerUserId, rail: e.rail,
          }))} owners={can(ctx.role, "merchant_investigate") ? v.owners : undefined} />
        )}
      </section>
      <section className={s.section} aria-labelledby="review">
        <h2 className={s.h2} id="review">Suggested for review ({v.needsReview.length})</h2>
        {v.needsReview.length === 0 ? <p>No payment is waiting for a review.</p> : (
          <ReviewQueue rows={v.needsReview.map((r) => ({ orderId: r.orderId, owner: r.attention?.owner ?? "—", reason: r.attention?.reason ?? r.ruleId, nextStep: r.attention?.nextStep ?? "—", rail: r.rail }))} />
        )}
      </section>
    </>
  );
}
