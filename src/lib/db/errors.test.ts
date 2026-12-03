import { describe, expect, it } from "vitest";
import { isForeignKeyViolation, isUniqueViolation, pgConstraint, pgErrorCode } from "@/lib/db/errors";

const pgError = (code: string, constraint?: string) => Object.assign(new Error("db"), { code, constraint });

describe("db error helpers", () => {
  it("reads the SQLSTATE from the error or its cause chain (DrizzleQueryError)", () => {
    expect(pgErrorCode(pgError("23505"))).toBe("23505");
    const wrapped = new Error("Failed query", { cause: pgError("23505", "users_email_unique") });
    expect(pgErrorCode(wrapped)).toBe("23505");
    expect(pgConstraint(wrapped)).toBe("users_email_unique");
  });

  it("matches the violation, optionally by constraint", () => {
    const wrapped = new Error("Failed query", { cause: pgError("23505", "users_email_unique") });
    expect(isUniqueViolation(wrapped)).toBe(true);
    expect(isUniqueViolation(wrapped, "users_email_unique")).toBe(true);
    expect(isUniqueViolation(wrapped, "other")).toBe(false);
    expect(isForeignKeyViolation(wrapped)).toBe(false);
  });

  it("ignores non-SQLSTATE codes and non-errors", () => {
    expect(pgErrorCode(Object.assign(new Error("x"), { code: "ECONNREFUSED" }))).toBeUndefined();
    expect(pgErrorCode("boom")).toBeUndefined();
    expect(pgErrorCode(null)).toBeUndefined();
  });
});
