import { describe, expect, it } from "vitest";
import { bellOf } from "../src/lib/clearline/merchant/bell";

describe("top-bar bell (v4 M3a, B132)", () => {
  it("shows no badge and says none unread at zero", () => {
    expect(bellOf(0)).toEqual({ label: "Notifications, none unread", badge: null });
  });
  it("says the exact count in words and in the badge", () => {
    expect(bellOf(1)).toEqual({ label: "Notifications, 1 unread", badge: "1" });
    expect(bellOf(3)).toEqual({ label: "Notifications, 3 unread", badge: "3" });
  });
  it("caps the badge at 99+ but keeps the exact number for screen readers", () => {
    expect(bellOf(250)).toEqual({ label: "Notifications, 250 unread", badge: "99+" });
  });
  it("treats a negative or broken count as none", () => {
    expect(bellOf(-2).badge).toBeNull();
    expect(bellOf(Number.NaN).badge).toBeNull();
  });
});
