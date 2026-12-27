"use client";

import { useId, useState } from "react";
import { Result, Submit, useMutation } from "@/components/control/forms";
import s from "@/components/control/control.module.css";

/** Same cap as the server (OFFCHAIN_CSV_MAX_CHARS, offchain-transfers.ts); a client file can't import server-only code. */
const MAX_CHARS = 2_000_000;

/**
 * v4 M1 (B240): upload a custodian's or exchange's transaction-history CSV. The browser reads the file's text and sends
 * it with the entity, the kind and the account's name to `/api/control/merchant/offchain`, which refuses the whole file
 * when any line is wrong (B239). Nothing is shown as stored before the server says so; the page then reloads.
 */
export function OffchainCsvImport({ flashKey, entities }: { flashKey: string; entities: { id: string; name: string }[] }) {
  const x = useMutation(flashKey);
  const id = useId();
  const [fileProblem, setFileProblem] = useState("");
  return (
    <form method="post" className={s.form} autoComplete="off" data-testid="import-offchain-form" onSubmit={async (ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget);
      const file = f.get("file");
      if (!(file instanceof File) || file.size === 0) { setFileProblem("Choose a CSV file first."); return; }
      if (file.size > MAX_CHARS * 4) { setFileProblem("That file is too large: upload up to about 2 MB of text at a time."); return; }
      setFileProblem("");
      const csv = await file.text();
      void x.run("POST", "/api/control/merchant/offchain", { entityId: String(f.get("entityId") ?? ""), kind: String(f.get("kind") ?? ""), source: String(f.get("source") ?? ""), csv }, (d) => {
        const stored = Number(d?.stored ?? 0), already = Number(d?.alreadyStored ?? 0);
        return `Saved: ${stored} movement${stored === 1 ? "" : "s"} stored${already ? `; ${already} ${already === 1 ? "was" : "were"} already stored and kept as they were` : ""}.`;
      });
    }}>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-entity`}>Entity</label>
        <select className={s.select} id={`${id}-entity`} name="entityId" required>
          {entities.map((e) => <option key={e.id} value={e.id}>{e.id} · {e.name}</option>)}
        </select>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-kind`}>Kind</label>
        <select className={s.select} id={`${id}-kind`} name="kind" required>
          <option value="custodian">Custodian</option>
          <option value="exchange">Exchange</option>
        </select>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-source`}>Account name</label>
        <input className={s.input} id={`${id}-source`} name="source" required maxLength={120} aria-describedby={`${id}-source-hint`} data-testid="import-offchain-source" />
        <p className={`${s.small} ${s.muted}`} id={`${id}-source-hint`}>e.g. Custody vault 3. Uploading the same account&apos;s file again stores only the new movements.</p>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-file`}>CSV file</label>
        <input className={s.input} id={`${id}-file`} name="file" type="file" accept=".csv,text/csv,text/plain" required aria-describedby={`${id}-hint`} data-testid="import-offchain-file" />
        <p className={`${s.small} ${s.muted}`} id={`${id}-hint`}>A header row with <strong>id</strong>, <strong>account</strong> (or vault), <strong>direction</strong>, <strong>asset</strong>, <strong>amount</strong> and <strong>time</strong> (with its time zone); <strong>network</strong>, <strong>tx hash</strong> and <strong>counterparty</strong> are optional. If any line is wrong, nothing is stored and each problem is listed by line.</p>
      </div>
      <div><Submit busy={x.busy}>Upload file</Submit></div>
      {fileProblem ? <p role="alert" className={`${s.result} ${s.resultError}`}>{fileProblem}</p> : <Result outcome={x.outcome} />}
    </form>
  );
}
