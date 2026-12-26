"use client";

import { useId, useState } from "react";
import { Result, Submit, useMutation } from "@/components/control/forms";
import s from "@/components/control/control.module.css";
import { WALLET_CSV_MAX_CHARS } from "@/lib/clearline/onboarding/wallet-csv";
import { MAX_WALLETS } from "@/lib/clearline/onboarding/wallets";

/**
 * v4 M3b (mockup 06-wallets-dark "Import CSV", B217): pick a CSV of wallets; the browser reads the file's text and
 * sends it, with the entity, to the setup call `import-wallets`, which checks every row and refuses the whole file
 * when any row is wrong. Nothing is shown as saved before the server says so; the page then reloads.
 */
export function WalletCsvImport({ flashKey, entities }: { flashKey: string; entities: { id: string; name: string }[] }) {
  const x = useMutation(flashKey);
  const id = useId();
  const [fileProblem, setFileProblem] = useState("");
  return (
    <form method="post" className={s.form} autoComplete="off" data-testid="import-wallets-form" onSubmit={async (ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget);
      const file = f.get("file");
      if (!(file instanceof File) || file.size === 0) { setFileProblem("Choose a CSV file first."); return; }
      if (file.size > WALLET_CSV_MAX_CHARS * 4) { setFileProblem(`That file is too large: import up to ${MAX_WALLETS} wallets at a time.`); return; }
      setFileProblem("");
      const csv = await file.text();
      void x.run("POST", "/api/control/merchant/setup/import-wallets", { entityId: String(f.get("entityId") ?? ""), csv }, (d) => {
        const added = Array.isArray(d?.added) ? d.added.length : 0;
        return `Saved: ${added} wallet${added === 1 ? "" : "s"} from the file ${added === 1 ? "is" : "are"} listed. They are read at the next reconciliation; a wallet that was already listed keeps its label.`;
      });
    }}>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-entity`}>Entity</label>
        <select className={s.select} id={`${id}-entity`} name="entityId" required>
          {entities.map((e) => <option key={e.id} value={e.id}>{e.id} · {e.name}</option>)}
        </select>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-file`}>CSV file</label>
        <input className={s.input} id={`${id}-file`} name="file" type="file" accept=".csv,text/csv,text/plain" required aria-describedby={`${id}-hint`} data-testid="import-wallets-file" />
        <p className={`${s.small} ${s.muted}`} id={`${id}-hint`}>A header row with <strong>label</strong> and <strong>address</strong>, then one wallet per row, up to {MAX_WALLETS}. Other columns are ignored: the address says its network. If any row is wrong, nothing is added and each problem is listed by row.</p>
      </div>
      <div><Submit busy={x.busy}>Import wallets</Submit></div>
      {fileProblem ? <p role="alert" className={`${s.result} ${s.resultError}`}>{fileProblem}</p> : <Result outcome={x.outcome} />}
    </form>
  );
}
