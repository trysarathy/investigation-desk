/**
 * One line under a payment's chain records, saying where they came from. It follows the workspace's data mode, so
 * fictional data is never described as a chain read, and a real company's data is never called a recorded fixture.
 * `read` is true when Clearline read the transfer from the chain itself, false when only a file names it, and null on
 * a screen that does not know (it then points to the payment, which does).
 */
export function chainSourceNote(dataMode: string, read: boolean | null): string {
  if (dataMode === "sample_company") return "Fictional sample data: no real chain was read.";
  if (dataMode !== "live") return "Recorded fixture (no live chain connection).";
  if (read === null) return "As stored at the last reconciliation. The payment page shows its finality and where it was read.";
  return read
    ? "Read from the chain. Only a final transfer can close a payment as chain-verified; a transfer that is not final yet is shown and the payment stays open."
    : "From an uploaded file. Clearline has not read this transfer on the chain itself.";
}
