/**
 * Postgres error helpers. Drizzle wraps the driver's error (DrizzleQueryError, the original in `cause`),
 * so these walk the cause chain looking for the SQLSTATE `code`.
 */

export const PG_ERROR = {
  UNIQUE_VIOLATION: "23505",
  FOREIGN_KEY_VIOLATION: "23503",
  NOT_NULL_VIOLATION: "23502",
  CHECK_VIOLATION: "23514",
} as const;

interface PgErrorLike {
  code: string;
  constraint?: string;
}

function findPgError(error: unknown): PgErrorLike | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current !== null && typeof current === "object"; depth++) {
    const code: unknown = Reflect.get(current, "code");
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) {
      const constraint: unknown = Reflect.get(current, "constraint");
      return { code, constraint: typeof constraint === "string" ? constraint : undefined };
    }
    current = Reflect.get(current, "cause");
  }
  return undefined;
}

export function pgErrorCode(error: unknown): string | undefined {
  return findPgError(error)?.code;
}

export function pgConstraint(error: unknown): string | undefined {
  return findPgError(error)?.constraint;
}

function isViolation(code: string, error: unknown, constraint?: string): boolean {
  const pg = findPgError(error);
  if (!pg || pg.code !== code) return false;
  return constraint === undefined || pg.constraint === constraint;
}

export const isUniqueViolation = (error: unknown, constraint?: string): boolean =>
  isViolation(PG_ERROR.UNIQUE_VIOLATION, error, constraint);

export const isForeignKeyViolation = (error: unknown, constraint?: string): boolean =>
  isViolation(PG_ERROR.FOREIGN_KEY_VIOLATION, error, constraint);

export const isNotNullViolation = (error: unknown): boolean => isViolation(PG_ERROR.NOT_NULL_VIOLATION, error);

export const isCheckViolation = (error: unknown, constraint?: string): boolean =>
  isViolation(PG_ERROR.CHECK_VIOLATION, error, constraint);
