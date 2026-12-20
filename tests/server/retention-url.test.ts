import { describe, expect, it } from "vitest";
import { retentionDatabaseUrl } from "@/server/privacy/retention-url";

const hosted = { CLEARLINE_DB_FROM_NEON: "1", CLEARLINE_OWNER_PASSWORD: "fictional p@ss/word#1", PGHOST_UNPOOLED: "ep-fictional.example.neon.tech" };

describe("retentionDatabaseUrl", () => {
  it("uses DATABASE_RETENTION_URL when it is set, even on a hosted deployment", () => {
    expect(retentionDatabaseUrl({ ...hosted, DATABASE_RETENTION_URL: "postgres://explicit@h/db" })).toBe("postgres://explicit@h/db");
  });
  it("builds the hosted owner login exactly as the hosted build does, password encoded", () => {
    expect(retentionDatabaseUrl(hosted)).toBe("postgres://clearline_owner:fictional%20p%40ss%2Fword%231@ep-fictional.example.neon.tech/clearline?sslmode=verify-full");
  });
  it("honours CLEARLINE_DB_NAME, CLEARLINE_DB_PORT and CLEARLINE_DB_SSLMODE=disable", () => {
    expect(retentionDatabaseUrl({ ...hosted, CLEARLINE_OWNER_PASSWORD: "x", CLEARLINE_DB_NAME: "clearline_pilot", CLEARLINE_DB_PORT: "5433", CLEARLINE_DB_SSLMODE: "disable" }))
      .toBe("postgres://clearline_owner:x@ep-fictional.example.neon.tech:5433/clearline_pilot?sslmode=disable");
  });
  it("returns undefined off Neon, without the owner password or host, or with a bad database name", () => {
    expect(retentionDatabaseUrl({})).toBeUndefined();
    expect(retentionDatabaseUrl({ ...hosted, CLEARLINE_DB_FROM_NEON: undefined })).toBeUndefined();
    expect(retentionDatabaseUrl({ ...hosted, CLEARLINE_OWNER_PASSWORD: undefined })).toBeUndefined();
    expect(retentionDatabaseUrl({ ...hosted, PGHOST_UNPOOLED: " " })).toBeUndefined();
    expect(retentionDatabaseUrl({ ...hosted, CLEARLINE_DB_NAME: "Bad-Name" })).toBeUndefined();
  });
  it("treats a blank DATABASE_RETENTION_URL as unset", () => {
    expect(retentionDatabaseUrl({ ...hosted, DATABASE_RETENTION_URL: "  " })).toMatch(/^postgres:\/\/clearline_owner:/);
  });
});
