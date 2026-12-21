"use client";

import { useId, useState } from "react";
import { Result, Submit, useMutation } from "@/components/control/forms";
import s from "@/components/control/control.module.css";

/** v4 P3 (B100): propose an exchange rate. Nothing is recorded until a different person with the Approver role approves it. */
export function RateForm({ entities, symbols, currencies }: { entities: { id: string; name: string; currency: string; zone: string }[]; symbols: string[]; currencies: string[] }) {
  const x = useMutation("rate"), id = useId();
  const [ent, setEnt] = useState(entities[0]), [symbol, setSymbol] = useState(symbols.includes("USDC") ? "USDC" : symbols[0]), [currency, setCurrency] = useState(entities[0].currency);
  return (
    <form className={s.form} autoComplete="off" data-testid="rate-form" onSubmit={(ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget), v = (k: string) => String(f.get(k) ?? "");
      void x.run("POST", "/api/control/merchant/rates", { entityId: ent.id, symbol, currency, rate: v("rate"), date: v("date"), time: v("time"), source: v("source") },
        () => "Sent for approval. The rate is used once a different person with the Approver role approves it.");
    }}>
      {entities.length > 1 ? (
        <div className={s.field}><label className={s.label} htmlFor={`${id}-e`}>Entity</label>
          <select className={s.select} id={`${id}-e`} value={ent.id} onChange={(e) => { const n = entities.find((y) => y.id === e.target.value)!; setEnt(n); setCurrency(n.currency); }}>{entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></div>
      ) : null}
      <div className={s.field}><label className={s.label} htmlFor={`${id}-s`}>Token</label>
        <select className={s.select} id={`${id}-s`} value={symbol} onChange={(e) => setSymbol(e.target.value)}>{symbols.map((y) => <option key={y}>{y}</option>)}</select></div>
      <div className={s.field}><label className={s.label} htmlFor={`${id}-c`}>Currency</label>
        <select className={s.select} id={`${id}-c`} value={currency} onChange={(e) => setCurrency(e.target.value)}>{currencies.map((y) => <option key={y}>{y}</option>)}</select></div>
      <div className={s.field}><label className={s.label} htmlFor={`${id}-r`}>{currency} for 1 {symbol}</label><input className={s.input} id={`${id}-r`} name="rate" inputMode="decimal" required maxLength={30} /></div>
      <div className={s.field}><label className={s.label} htmlFor={`${id}-d`}>Date</label><input className={s.input} id={`${id}-d`} name="date" type="date" required /></div>
      <div className={s.field}><label className={s.label} htmlFor={`${id}-t`}>From this time ({ent.zone})</label><input className={s.input} id={`${id}-t`} name="time" type="time" required defaultValue="00:00" aria-describedby={`${id}-th`} />
        <p className={s.hint} id={`${id}-th`}>The rate values payments received in the 24 hours after this time.</p></div>
      <div className={s.field}><label className={s.label} htmlFor={`${id}-o`}>Where the rate is from</label><input className={s.input} id={`${id}-o`} name="source" required minLength={3} maxLength={120} /></div>
      <div><Submit busy={x.busy}>Send for approval</Submit></div>
      <Result outcome={x.outcome} />
    </form>
  );
}
