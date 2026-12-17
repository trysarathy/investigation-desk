import { afterEach, describe, expect, it, vi } from "vitest";

// The toast queue only (the component renders in the browser): it must be safe before the Toaster mounts, keep at
// most 3, ignore empty messages, and tell a mounted Toaster to drain.
describe("UX 6: confirmation toasts", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  it("queues before the Toaster mounts, keeps the newest 3, ignores empty messages and signals the Toaster", async () => {
    const win = new EventTarget();
    vi.stubGlobal("window", win);
    const { toast, takeToasts } = await import("@/components/ui/Toaster");
    let signals = 0;
    win.addEventListener("cl-toast", () => { signals++; });
    toast("");
    for (const m of ["one", "two", "three", "four"]) toast(m);
    expect(signals).toBe(4);
    expect(takeToasts().map((t) => t.message)).toEqual(["two", "three", "four"]);
    expect(takeToasts()).toEqual([]);
  });

  it("marks a confirmation whose control is gone as one to announce", async () => {
    vi.stubGlobal("window", new EventTarget());
    const { toast, takeToasts } = await import("@/components/ui/Toaster");
    toast("Marked 207 notification(s) read.", { announce: true });
    toast("Assigned.");
    expect(takeToasts().map((t) => [t.message, !!t.announce])).toEqual([["Marked 207 notification(s) read.", true], ["Assigned.", false]]);
  });

  it("does nothing on the server (no window)", async () => {
    const { toast, takeToasts } = await import("@/components/ui/Toaster");
    toast("Saved");
    expect(takeToasts()).toEqual([]);
  });
});
