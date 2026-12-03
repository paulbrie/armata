import "server-only";
import bcrypt from "bcryptjs";

export const BCRYPT_COST = 12;

/** A real bcrypt hash of a throwaway password: compared against when the email is unknown, so timing doesn't reveal it. */
export const DUMMY_PASSWORD_HASH = "$2b$12$528x.1araT/BjZ/hh6p0GOa/z3g35adGuKw528vG2Rx.fm0RL76Oe";

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}
