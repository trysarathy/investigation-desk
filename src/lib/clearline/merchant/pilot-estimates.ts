/**
 * v3 Step 10 (master prompt §10 screen 10, Admin pilot metrics): time to first result and an hours-saved ESTIMATE.
 * Both come only from the organisation's own records, never from a typed benchmark:
 *   - time to first result: first file uploaded → first reconciliation run that finished without failing;
 *   - hours saved (estimate): the organisation's own logged minutes per payment a person handled, times the payments
 *     matched automatically. Shown only once at least MIN_HANDLED payments were handled by a person and some minutes
 *     were logged; otherwise it says what is missing. Always labelled "Estimate" with its inputs and n.
 * Pure.
 */
export const MIN_HANDLED_FOR_ESTIMATE = 5;

export interface PilotEstimateInput {
  firstUploadAt: string | null; firstResultAt: string | null;
  minutesLogged: number; handledByPerson: number; matchedAutomatically: number;
}
export interface PilotEstimates {
  timeToFirstResult: { minutes: number | null; text: string };
  hoursSaved: { hours: number | null; label: "Estimate"; text: string };
}

const dur = (min: number) => (min < 1 ? "under a minute" : min < 90 ? `${Math.round(min)} min` : min < 48 * 60 ? `${(min / 60).toFixed(1)} h` : `${(min / 1440).toFixed(1)} days`);

export function pilotEstimates(i: PilotEstimateInput): PilotEstimates {
  let timeToFirstResult: PilotEstimates["timeToFirstResult"];
  if (!i.firstUploadAt) timeToFirstResult = { minutes: null, text: "No file uploaded yet." };
  else if (!i.firstResultAt) timeToFirstResult = { minutes: null, text: "Files uploaded; no reconciliation run has finished yet." };
  else {
    const min = Math.max(0, (Date.parse(i.firstResultAt) - Date.parse(i.firstUploadAt)) / 60_000);
    timeToFirstResult = { minutes: Math.round(min * 10) / 10, text: `${dur(min)} from the first file uploaded to the first finished run.` };
  }

  let hoursSaved: PilotEstimates["hoursSaved"];
  if (i.minutesLogged <= 0) hoursSaved = { hours: null, label: "Estimate", text: "Not estimated: no minutes logged yet. Log the time your team spends on payments a person handles." };
  else if (i.handledByPerson < MIN_HANDLED_FOR_ESTIMATE) hoursSaved = { hours: null, label: "Estimate", text: `Not estimated: ${i.handledByPerson} payment${i.handledByPerson === 1 ? "" : "s"} handled by a person so far; the estimate needs at least ${MIN_HANDLED_FOR_ESTIMATE}.` };
  else {
    const perPayment = i.minutesLogged / i.handledByPerson;
    const hours = Math.round(((perPayment * i.matchedAutomatically) / 60) * 10) / 10;
    hoursSaved = { hours, label: "Estimate", text: `Estimate, not measured: ${i.minutesLogged} min logged over ${i.handledByPerson} payments handled by a person (${perPayment.toFixed(1)} min each), times ${i.matchedAutomatically} payments matched automatically.` };
  }
  return { timeToFirstResult, hoursSaved };
}
