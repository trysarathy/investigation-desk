import { describe, expect, it } from "vitest";
import { NO_CUSTOMER, UNKNOWN_SENDER, counterpartyOptions, customerOptions, fitsCounterparty, fitsCustomer, fitsDue } from "@/lib/clearline/merchant/workbench";

// B207 (mockup 04): Counterparty, Customer and Due filters above the workbench lists.
describe("workbench filters", () => {
  it("offers each named counterparty once, by name, then Unknown sender only when a payment has no name", () => {
    expect(counterpartyOptions([{ counterparty: "orbit Labs" }, { counterparty: "Lumen Retail" }, { counterparty: "Lumen Retail" }])).toEqual([
      { value: "Lumen Retail", label: "Lumen Retail" }, { value: "orbit Labs", label: "orbit Labs" },
    ]);
    expect(counterpartyOptions([{ counterparty: "Lumen Retail" }, { counterparty: null }, {}]).at(-1)).toEqual({ value: UNKNOWN_SENDER, label: "Unknown sender" });
  });
  it("keeps the right payments", () => {
    expect(fitsCounterparty("", { counterparty: null })).toBe(true);
    expect(fitsCounterparty(UNKNOWN_SENDER, { counterparty: null })).toBe(true);
    expect(fitsCounterparty(UNKNOWN_SENDER, { counterparty: "Lumen Retail" })).toBe(false);
    expect(fitsCounterparty("Lumen Retail", { counterparty: "Lumen Retail" })).toBe(true);
    expect(fitsCounterparty("Lumen Retail", { counterparty: "Orbit Labs" })).toBe(false);
  });
  it("filters invoices by customer, with No customer named for the rest", () => {
    expect(customerOptions([{ customer: "Kite Studio" }, { customer: null }]).map((o) => o.label)).toEqual(["Kite Studio", "No customer named"]);
    expect(fitsCustomer(NO_CUSTOMER, { customer: null })).toBe(true);
    expect(fitsCustomer(NO_CUSTOMER, { customer: "Kite Studio" })).toBe(false);
    expect(fitsCustomer("Kite Studio", { customer: "Kite Studio" })).toBe(true);
  });
  it("splits due dates into past due, the next 7 days and later, on the entity's own day", () => {
    const today = "2026-12-01";
    expect(fitsDue("overdue", "2026-11-30", today)).toBe(true);
    expect(fitsDue("overdue", today, today)).toBe(false);
    expect(fitsDue("week", today, today)).toBe(true);
    expect(fitsDue("week", "2026-12-08", today)).toBe(true);
    expect(fitsDue("week", "2026-12-09", today)).toBe(false);
    expect(fitsDue("later", "2026-12-09", today)).toBe(true);
    expect(fitsDue("week", "2027-01-01", "2026-12-28")).toBe(true); // across the year end
    expect(fitsDue("none", null, today)).toBe(true);
    expect(fitsDue("overdue", null, today)).toBe(false);
    expect(fitsDue("", null, today)).toBe(true);
  });
});
