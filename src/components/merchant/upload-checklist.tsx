"use client";

import { useId, useState } from "react";
import type { FileType } from "@/lib/clearline/mapping";
import { FILE_TYPE_LABELS, statusLabel } from "@/lib/clearline/upload-words";
import { UPLOAD_STEPS, broughtInLine, declinedLine, uploadSteps, type StepUpload } from "@/lib/clearline/upload-steps";
import { UploadForm, type BankAccountChoice } from "./upload-forms";
import s from "@/components/control/control.module.css";
import c from "./upload-checklist.module.css";

type Entity = { id: string; name: string; currency: string };

/**
 * The uploads page as five steps for one entity: what is brought in, what comes next, and what was declined. The
 * entity chosen here is the upload form's entity (the select joins the form), and a step's button preselects its file
 * type in the form. Nothing is uploaded or changed from here.
 */
export function UploadChecklist({ entities, bankAccounts, uploads, mayUpload }: { entities: Entity[]; bankAccounts: BankAccountChoice[]; uploads: StepUpload[]; mayUpload: boolean }) {
  const id = useId();
  const formId = `${id}-form`;
  const nextOf = (e: string): FileType => (e ? uploadSteps(uploads, e).find((v) => v.state === "next")?.step.fileType : undefined) ?? UPLOAD_STEPS[0].fileType;
  const [entityId, setEntityId] = useState(entities.length === 1 ? entities[0].id : "");
  const [fileType, setFileType] = useState<FileType>(() => nextOf(entityId));
  /** Once the person picks a type themselves, a new entity choice no longer moves it. */
  const [picked, setPicked] = useState(false);
  const views = entityId ? uploadSteps(uploads, entityId) : null;
  const done = views?.filter((v) => v.state === "done").length ?? 0;
  const entity = entities.find((e) => e.id === entityId);
  const choose = (e: string) => { setEntityId(e); if (!picked) setFileType(nextOf(e)); };
  const doneFor = (e: string) => uploadSteps(uploads, e).filter((v) => v.state === "done").length;
  const pick = (t: FileType) => { setPicked(true); setFileType(t); };
  const start = (t: FileType) => {
    pick(t);
    const form = document.getElementById(formId);
    form?.scrollIntoView({ block: "start", behavior: "smooth" });
    form?.querySelector<HTMLInputElement>("input[type=file]")?.focus({ preventScroll: true });
  };

  return (
    <>
      <section className={s.section} aria-labelledby={`${id}-h`}>
        <h2 className={s.h2} id={`${id}-h`}>Your files, step by step</h2>
        <div className={c.card}>
          <div className={c.head}>
            <div className={c.entity}>
              <label className={s.label} htmlFor={`${id}-entity`}>Entity</label>
              <select className={s.select} id={`${id}-entity`} required value={entityId} {...(mayUpload ? { form: formId, name: "entityId" } : {})}
                onChange={(ev) => choose(ev.currentTarget.value)}>
                {entities.length === 1 ? null : <option value="" disabled>Choose an entity</option>}
                {entities.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.id}, {e.currency})</option>)}
              </select>
            </div>
            <p className={c.summary} data-testid="upload-steps-summary" aria-live="polite">
              {!entity ? "Choose an entity to see which of its files are already brought in."
                : done === UPLOAD_STEPS.length ? `All ${UPLOAD_STEPS.length} files are brought in for ${entity.name}.`
                : `${done} of ${UPLOAD_STEPS.length} files brought in for ${entity.name}.`}
            </p>
          </div>
          {!entity ? (
            <ul className={c.pick} aria-label="Entities">
              {entities.map((e) => <li key={e.id}><button type="button" className={s.buttonSecondary} onClick={() => choose(e.id)}>{e.name} <span className={c.pickCount}>· {doneFor(e.id)} of {UPLOAD_STEPS.length} brought in</span></button></li>)}
            </ul>
          ) : null}
          <ol className={c.steps} data-testid="upload-steps">
            {UPLOAD_STEPS.map((step, i) => {
              const v = views?.[i];
              const isNext = v?.state === "next";
              return (
                <li key={step.fileType} className={`${c.step} ${isNext ? c.stepNext : ""}`} data-testid={`upload-step-${step.fileType}`} data-state={v?.state ?? "unknown"}>
                  <span className={`${c.marker} ${v?.state === "done" ? c.markerDone : isNext ? c.markerNext : ""}`} aria-hidden="true">
                    {v?.state === "done" ? <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m3.5 8.5 3 3 6-7" /></svg> : step.n}
                  </span>
                  <div className={c.body}>
                    <p className={c.title}>
                      <span className={c.srOnly}>{`Step ${step.n}: `}</span>{step.title}
                      {isNext ? <span className={c.nextTag}>Next</span> : null}
                      {v?.state === "done" ? <span className={c.srOnly}> (done)</span> : null}
                    </p>
                    <p className={c.what}>{step.what} <span className={c.type}>File type: {FILE_TYPE_LABELS[step.fileType]}</span></p>
                    {v?.broughtIn ? <p className={c.done}>{broughtInLine(v.broughtIn)}</p> : null}
                    {v?.inProgress ? <p className={c.progress}>In progress · {v.inProgress.originalName} · {statusLabel(v.inProgress.status)} · <a href={`/control/merchant/uploads/${encodeURIComponent(v.inProgress.id)}`}>Continue</a></p> : null}
                    {v?.declined ? <p className={c.problem} role="note"><span aria-hidden="true" className={c.problemIcon}>!</span>{declinedLine(v.declined)}</p> : null}
                  </div>
                  {mayUpload && v && v.state !== "done" ? (
                    <button type="button" className={isNext ? s.button : s.buttonSecondary} onClick={() => start(step.fileType)}>{step.action}</button>
                  ) : null}
                </li>
              );
            })}
          </ol>
          <p className={c.foot}>Each step counts as done once a file of that type has been brought into reconciliation. Ledger invoices, for month-end comparison, are optional and can be uploaded at any time.</p>
        </div>
      </section>
      {mayUpload ? (
        <section className={s.section} aria-labelledby="new-upload">
          <h2 className={s.h2} id="new-upload">Upload a file</h2>
          <div className={s.panel}><UploadForm entities={entities} bankAccounts={bankAccounts} control={{ formId, entityId, fileType, onFileType: pick }} /></div>
        </section>
      ) : null}
    </>
  );
}
