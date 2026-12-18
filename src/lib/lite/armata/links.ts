import { turn, type SideFrame } from "./frame";
import type { ArmataKind } from "./kinds";

export const LINK_MODES = ["off", "peers", "specialists"] as const;
export type LinkMode = (typeof LINK_MODES)[number];
const REQUESTS = ["help", "attack together", "scout", "AA cover", "artillery"] as const;
export const LINK_OUTPUTS = ["signal", ...REQUESTS] as const;
export const LINK_INPUTS = ["mean signal", ...REQUESTS.flatMap((name) => [`request: ${name}`, `${name} across`, `${name} ahead`] as const)] as const;
export const TEAM_INPUTS = ["team AA cover", "team artillery"] as const;

interface Transmission {
  id: number;
  kind: ArmataKind;
  at: readonly number[];
  values: Float32Array;
}

export interface Contact {
  hit: boolean;
  allies: number;
  ground: number;
  air: number;
  nearObjective: boolean;
}

/** Only identified enemies from this side's view. No contact is inferred from an anonymous blip. */
export function allowedRequests({ hit, allies, ground, air, nearObjective }: Contact): boolean[] {
  const enemies = ground + air;
  return [hit || enemies > allies, enemies > 0 && allies > 0, nearObjective && !hit && !enemies, air > 0, ground > 0];
}

const distance2 = (a: Transmission, b: Transmission) => (a.at[0]! - b.at[0]!) ** 2 + (a.at[1]! - b.at[1]!) ** 2;

/** One instance per side and battle. Delivery is frozen before either the commander or the first unit runs. */
export class PilotLinks {
  private pending: Transmission[] = [];
  private readonly inbox = new Map<number, Float32Array>();
  readonly team = new Float32Array(TEAM_INPUTS.length);

  constructor(private readonly mode: LinkMode) {}

  send(id: number, kind: ArmataKind, position: readonly number[], output: Float32Array, allowed?: readonly boolean[]) {
    if (this.mode === "off") return;
    const values = output.slice(-LINK_OUTPUTS.length);
    for (let i = 1; i < values.length; i++) values[i] = allowed && !allowed[i - 1] ? 0 : Math.max(0, values[i]!);
    this.pending.push({ id, kind, at: [position[0]!, position[1]!], values });
  }

  read(id: number, input: Float32Array) {
    const values = this.inbox.get(id);
    if (values) input.set(values, input.length - LINK_INPUTS.length);
    else input.fill(0, input.length - LINK_INPUTS.length);
  }

  advance(frame: SideFrame, active: ReadonlySet<number>) {
    this.inbox.clear();
    this.team.fill(0);
    const pilots = this.pending.filter((p) => active.has(p.id)).sort((a, b) => a.id - b.id);
    this.pending = [];
    const counts = new Map<number, number>();
    for (const p of pilots) this.inbox.set(p.id, new Float32Array(LINK_INPUTS.length));
    for (const from of pilots) {
      const others = pilots.filter((p) => p !== from).sort((a, b) => distance2(from, a) - distance2(from, b) || a.id - b.id);
      const peers = others.slice(0, 2);
      for (const to of peers) {
        const input = this.inbox.get(to.id)!;
        input[0] = input[0]! + from.values[0]!;
        counts.set(to.id, (counts.get(to.id) ?? 0) + 1);
      }
      for (const [i, name] of REQUESTS.entries()) {
        const strength = from.values[i + 1]!;
        if (strength <= 0) continue;
        let recipients = peers;
        if (name === "AA cover" || name === "artillery") {
          const slot = name === "AA cover" ? 0 : 1;
          this.team[slot] = Math.max(this.team[slot]!, strength);
          if (this.mode === "specialists") {
            const specialist = others.find((p) => p.kind === (slot === 0 ? "airDefense" : "artillery"));
            if (!specialist) continue;
            recipients = [specialist];
          }
        }
        for (const to of recipients) {
          const input = this.inbox.get(to.id)!;
          const index = 1 + 3 * i;
          if (strength <= input[index]!) continue; // strongest wins, then smallest sender id
          const [across, ahead] = turn(frame, from.at[0]! - to.at[0]!, from.at[1]! - to.at[1]!);
          input[index] = strength;
          input[index + 1] = Math.max(-1, Math.min(1, across));
          input[index + 2] = Math.max(-1, Math.min(1, ahead));
        }
      }
    }
    for (const [id, count] of counts) {
      const input = this.inbox.get(id)!;
      input[0] = input[0]! / count;
    }
  }
}
