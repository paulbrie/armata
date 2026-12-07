import { afterEach, describe, expect, it, vi } from "vitest";
import { TerminalHub } from "@/lib/terminal/hub";
import { closeTerminal, listTerminals, openTerminal, setTerminalDeps, terminalOutput, writeTerminal } from "@/services/server/terminalService";
import type { SessionClaims } from "@/schemas/common/auth";

vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return { ...actual, env: actual.parseEnv({ ...process.env, SUPER_ADMIN_EMAILS: "boss@example.com" }) };
});

// the super admin (SUPER_ADMIN_EMAILS), an admin who isn't one, a user
const admin: SessionClaims = { sub: "6f9b7c1e-0000-4000-8000-000000000001", email: "boss@example.com", role: "admin" };
const otherAdmin: SessionClaims = { sub: "6f9b7c1e-0000-4000-8000-000000000003", email: "ops@example.com", role: "admin" };
const user: SessionClaims = { ...admin, sub: "6f9b7c1e-0000-4000-8000-000000000002", role: "user" };

describe("terminalService (the super admins' web terminal)", () => {
  let hub: TerminalHub;
  afterEach(() => {
    hub?.closeAll();
    setTerminalDeps(null);
  });

  it("is for super admins only (#441: not every admin)", async () => {
    setTerminalDeps({ hub: (hub = new TerminalHub()), enabled: true });
    expect(() => listTerminals(user)).toThrow(/super admins/);
    await expect(openTerminal(user, { cols: 80, rows: 24 })).rejects.toThrow(/super admins/);
    expect(() => listTerminals(otherAdmin)).toThrow(/super admins/);
    await expect(openTerminal(otherAdmin, { cols: 80, rows: 24 })).rejects.toThrow(/super admins/);
  });

  it("is off unless the server turns it on", async () => {
    setTerminalDeps({ hub: (hub = new TerminalHub()), enabled: false });
    expect(listTerminals(admin)).toEqual({ enabled: false, terminals: [] });
    await expect(openTerminal(admin, { cols: 80, rows: 24 })).rejects.toThrow(/ADMIN_TERMINAL=on/);
  });

  it("opens a shell in the project's folder, and closes it", async () => {
    setTerminalDeps({ hub: (hub = new TerminalHub()), enabled: true });
    const terminal = await openTerminal(admin, { cols: 80, rows: 24 });
    expect(listTerminals(admin).terminals.map(({ id }) => id)).toEqual([terminal.id]);
    writeTerminal(admin, terminal.id, "pwd\n");
    let seen = "";
    let after = 0;
    for (let i = 0; i < 40 && !seen.includes(process.cwd()); i++) {
      const output = await terminalOutput(admin, terminal.id, after);
      seen += Buffer.from(output.data, "base64").toString("utf8");
      after = output.next;
    }
    expect(seen).toContain(process.cwd());
    await closeTerminal(admin, terminal.id);
    expect(listTerminals(admin).terminals).toEqual([]);
  });
});
