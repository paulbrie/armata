import { BriefingSchema, BriefingVersionSchema, SUPPORTED_APIS, type Briefing } from "@/schemas/armata/briefing";
import { BatchReplySchema, type CommandAck, type WireOrder } from "@/schemas/armata/orders";
import type { Ticket } from "@/schemas/armata/lobby";
import { postJson } from "@/lib/armata/lobby";
import { ArmataHttpError, readRecords, type Fetcher, type StreamRecord } from "@/lib/armata/stream";
import type { AnnotationChange } from "@/lib/armata/annotations";

/**
 * The three calls of a battle server (developer docs, "The three calls"), with the rules of conduct:
 * one batch in flight, `seq` counting up from the clock, batches no bigger than the order allowance.
 */

export interface SendResult {
  /** one per order sent, in order; null for an order whose batch was refused whole */
  acks: (CommandAck | null)[];
  /** why a batch was refused whole (rate, invalid, sequence, not_seated, unavailable) */
  refused: string[];
}

export class UnsupportedBattleApiError extends Error {
  constructor(api: number) {
    super(`the battle speaks api ${api}; this agent knows ${SUPPORTED_APIS.join(", ")} (update the agent and run npm run armata:fetch)`);
    this.name = "UnsupportedBattleApiError";
  }
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

export class BattleConnection {
  private seq = Date.now();
  private inFlight: Promise<unknown> = Promise.resolve();
  readonly base: string;

  constructor(
    readonly ticket: Ticket,
    private readonly credential: string,
    private readonly fetcher: Fetcher = fetch,
  ) {
    this.base = `${ticket.address.replace(/\/+$/, "")}/battles/${encodeURIComponent(ticket.battle)}`;
  }

  async briefing(): Promise<Briefing> {
    const response = await this.fetcher(`${this.base}/briefing`, { headers: { "X-Player": this.credential } });
    if (!response.ok) throw new ArmataHttpError(`${this.base}/briefing`, response.status, await response.text().catch(() => ""));
    const payload: unknown = await response.json();
    const { api } = BriefingVersionSchema.parse(payload);
    if (!SUPPORTED_APIS.includes(api)) throw new UnsupportedBattleApiError(api);
    return BriefingSchema.parse(payload);
  }

  /** The side's view, a record a tick; `after` resumes after the last record handled. */
  stream(options: { after?: number | null; signal?: AbortSignal } = {}): AsyncGenerator<StreamRecord> {
    const query = options.after == null ? "" : `?after=${options.after}`;
    return readRecords(`${this.base}/stream${query}`, this.credential, { signal: options.signal, fetcher: this.fetcher });
  }

  /**
   * Sends orders in batches of at most `perSecond` (the briefing's `rules.commands.orders_per_s`), a second
   * apart, one batch in flight. A batch refused `rate` is retried once a second later, with a new seq;
   * any other refusal settles it (never resend a refused batch).
   */
  send(orders: WireOrder[], options: { perSecond: number; signal?: AbortSignal }): Promise<SendResult> {
    const run = this.inFlight.then(() => this.sendNow(orders, options));
    this.inFlight = run.catch(() => {});
    return run;
  }

  private async sendNow(orders: WireOrder[], options: { perSecond: number; signal?: AbortSignal }): Promise<SendResult> {
    const size = Math.max(1, Math.floor(options.perSecond));
    const acks: (CommandAck | null)[] = [];
    const refused: string[] = [];
    for (let start = 0; start < orders.length; start += size) {
      if (start > 0) await sleep(1000, options.signal);
      const chunk = orders.slice(start, start + size);
      let reply = await this.post(chunk);
      if ("refused" in reply && reply.refused === "rate") {
        await sleep(1000, options.signal);
        reply = await this.post(chunk);
      }
      if ("refused" in reply) {
        refused.push(reply.refused);
        acks.push(...chunk.map(() => null));
        continue;
      }
      const byId = new Map(reply.results.map((result) => [result.id, result.ack]));
      acks.push(...chunk.map((_, index) => byId.get(index) ?? null));
    }
    return { acks, refused };
  }

  /**
   * #945: notes for the people watching (developer docs, "Annotations for watchers"): `share` on puts up `set` and takes
   * down `clear`. Never throws: a refusal (`rate`, `ended`, `invalid`…) or a failed request is answered, not raised, so
   * the battle goes on whatever the watchers see.
   */
  async annotate(change: AnnotationChange & { share?: boolean }): Promise<{ ok: true } | { refused: string }> {
    try {
      const reply = await postJson(`${this.base}/annotate`, this.credential, { share: change.share ?? true, set: change.set, clear: change.clear }, this.fetcher);
      if (reply && typeof reply === "object" && "refused" in reply && typeof reply.refused === "string") return { refused: reply.refused };
      return { ok: true };
    } catch (failure) {
      return { refused: failure instanceof Error ? failure.message : String(failure) };
    }
  }

  private async post(orders: WireOrder[]) {
    const body = { seq: ++this.seq, items: orders.map((order, id) => ({ id, order, queued: false })) };
    return BatchReplySchema.parse(await postJson(`${this.base}/up`, this.credential, body, this.fetcher));
  }
}
