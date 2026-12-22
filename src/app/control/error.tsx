"use client";

import Link from "next/link";
import s from "@/components/control/control.module.css";

/**
 * v4 M3b (B113): the error state for every Control page that has no closer one (sign-in, security, invite, verify,
 * platform, the public demo). Same words as the workspace pages' error state, never a stack trace or partial data, plus
 * a way back to sign-in because these pages can be reached without an open session.
 */
export default function ControlError({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className={s.main}>
      <section aria-labelledby="control-err" role="alert">
        <h1 className={s.title} id="control-err">This page could not load</h1>
        <p className={s.lede}>The server could not answer just now. Nothing was changed. Try again; if it keeps happening, go back to sign-in.</p>
        <p>
          <button type="button" className={s.button} onClick={() => reset()}>Try again</button>{" "}
          <Link href="/control/sign-in" style={{ marginLeft: 12 }}>Back to sign-in</Link>
        </p>
      </section>
    </main>
  );
}
