import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SESSION_HOURS, SIGN_IN_CODE_MINUTES_SHOWN, SSO_NOT_BUILT, signInLines } from "@/lib/clearline/sign-in-facts";
import { signInMethods } from "@/server/auth-methods";
import { NOT_BUILT_YET } from "@/lib/clearline/security-status";

// B269: "How people sign in" on "How Clearline handles your data" says what this server offers, and that SSO is not built
const states = (env: Record<string, string | undefined>) => Object.fromEntries(signInLines(signInMethods(env)).map((l) => [l.id, l.state]));

describe("sign-in lines (honest, read from configuration)", () => {
  it("a server with nothing set offers email and password only, and never claims SSO", () => {
    expect(states({})).toEqual({ password: "on", google: "off", "email-code": "off", session: "on", sso: "off" });
    expect(signInLines(signInMethods({})).find((l) => l.id === "sso")!.detail).toBe("Not built yet.");
  });
  it("Google and email codes turn on only with their own settings", () => {
    expect(states({ CLEARLINE_GOOGLE_CLIENT_ID: "x" }).google).toBe("off");
    expect(states({ CLEARLINE_GOOGLE_CLIENT_ID: "x", CLEARLINE_GOOGLE_CLIENT_SECRET: "y" }).google).toBe("on");
    expect(states({ CLEARLINE_EMAIL_SENDER: "outbox" })["email-code"]).toBe("on");
    expect(states({ CLEARLINE_GOOGLE_CLIENT_ID: "x", CLEARLINE_GOOGLE_CLIENT_SECRET: "y", RESEND_API_KEY: "k" }).sso).toBe("off");
  });
  it("the numbers shown equal the server's own constants", () => {
    expect(readFileSync("src/server/auth.ts", "utf8")).toContain(`SESSION_SECONDS = ${SESSION_HOURS} * 60 * 60`);
    expect(readFileSync("src/server/passwordless.ts", "utf8")).toContain(`SIGN_IN_CODE_MINUTES = ${SIGN_IN_CODE_MINUTES_SHOWN};`);
  });
  it("SSO is listed as not built, on the page and in docs/SECURITY.md", () => {
    expect(NOT_BUILT_YET).toContain(SSO_NOT_BUILT);
    expect(readFileSync("docs/SECURITY.md", "utf8")).toContain(SSO_NOT_BUILT);
  });
  it("roles live on the membership, not on the sign-in account (the reason the structure is SSO-ready)", () => {
    const schema = readFileSync("src/server/db/schema.ts", "utf8");
    const account = schema.slice(schema.indexOf('pgTable("accounts"'), schema.indexOf("});", schema.indexOf('pgTable("accounts"')));
    expect(account).toContain('providerId: text("provider_id")');
    expect(account).not.toMatch(/\brole\b/);
  });
});
