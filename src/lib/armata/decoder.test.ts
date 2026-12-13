import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import pino from "pino";
import { runAgent, type DecisionRecord } from "@/lib/armata/runner";
import { ScriptedCommander } from "@/lib/armata/commanders/scripted";
import { fakeServer, jsonReply, streamReply } from "@/lib/armata/fake-server.test-helper";
import { sampleBriefing } from "@/lib/armata/fixtures";
import { DEFAULT_CLIENT_DIR, DecoderMissingError, loadDecoderFactory } from "@/lib/armata/decoder";
import { encodeRecord, publicationWords, RecordParser, recordJson } from "@/lib/armata/stream";
import { StreamOpenSchema } from "@/schemas/armata/lobby";
import { PlainViewSchema } from "@/schemas/armata/view";

// Runs against Armata's real decoder when it has been fetched (`npm run armata:fetch -- --sample`): the docs'
// recorded stream must decode, through our loader and framing, to the views recorded beside it.
const sample = join(DEFAULT_CLIENT_DIR, "sample-stream.json");
const fetched = existsSync(join(DEFAULT_CLIENT_DIR, "frame_reader_bg.wasm")) && existsSync(sample);

/**
 * #945: whether the decoder reads the docs' sample: armata.game's build of 2026-12-13 changed its publications'
 * layout and its decoder refuses the older sample ("the publication layout is not this writer's") until the docs
 * record a new one. The sample's tests wait for it; the battles themselves are read by the new decoder.
 */
async function sampleFits(): Promise<boolean> {
  if (!fetched) return false;
  const recorded = JSON.parse(readFileSync(sample, "utf8")) as { streams: { bytes: string }[] };
  const decoder = (await loadDecoderFactory())();
  try {
    for (const record of new RecordParser().push(Buffer.from(recorded.streams[0]!.bytes, "base64"))) {
      if (record.kind === "open") {
        const open = recordJson(record, StreamOpenSchema);
        if (open.resume === "keyframe") decoder.open(open.layout!);
      }
      if (record.kind !== "publication") continue;
      decoder.decode(publicationWords(record));
      return true;
    }
    return true;
  } catch (error) {
    if (/publication layout is not this writer/.test(String(error))) return false;
    throw error;
  }
}
const readable = await sampleFits();

describe("loadDecoderFactory", () => {
  it("says how to get the decoder when it's missing", async () => {
    await expect(loadDecoderFactory("/nonexistent")).rejects.toBeInstanceOf(DecoderMissingError);
  });

  it.runIf(readable)("decodes the docs' sample streams to their recorded views (join, and both resumes)", async () => {
    const recorded = JSON.parse(readFileSync(sample, "utf8")) as {
      streams: { name: string; bytes: string; records: { id: number; view: unknown }[] }[];
    };
    const factory = await loadDecoderFactory();
    const join = recorded.streams[0]!;

    const decodeStream = (stream: (typeof recorded.streams)[number], decoder = factory()) => {
      const records = new RecordParser().push(Buffer.from(stream.bytes, "base64"));
      const views: unknown[] = [];
      for (const record of records) {
        if (record.kind === "open") {
          const open = recordJson(record, StreamOpenSchema);
          if (open.resume === "keyframe") decoder.open(open.layout!);
        }
        if (record.kind !== "publication") continue;
        decoder.decode(publicationWords(record));
        views.push(decoder.plainView());
      }
      return { views, decoder };
    };

    const joined = decodeStream(join);
    expect(joined.views).toHaveLength(join.records.length);
    joined.views.forEach((view, index) => expect(view).toEqual(join.records[index]!.view));
    // what the commander reads parses from every one of them
    for (const view of joined.views) expect(PlainViewSchema.safeParse(view).success).toBe(true);

    // "resume, keyframe": a fresh decoder from the keyframe that follows
    const keyframe = recorded.streams.find((stream) => stream.name === "resume, keyframe")!;
    const resumed = decodeStream(keyframe);
    resumed.views.forEach((view, index) => expect(view).toEqual(keyframe.records[index]!.view));

    // "resume, continued": the join stream's decoder after its record 6 carries on
    const continued = recorded.streams.find((stream) => stream.name === "resume, continued")!;
    const partial = factory();
    for (const record of new RecordParser().push(Buffer.from(join.bytes, "base64"))) {
      if (record.kind === "open") partial.open(recordJson(record, StreamOpenSchema).layout!);
      if (record.kind === "publication") partial.decode(publicationWords(record));
      if (record.id === 6) break;
    }
    const carried = decodeStream(continued, partial);
    carried.views.forEach((view, index) => expect(view).toEqual(continued.records[index]!.view));
  });

  it.runIf(readable)("plays the recorded battle end to end: real decoder, the runner, a decision sent", async () => {
    const recorded = JSON.parse(readFileSync(sample, "utf8")) as { streams: { bytes: string }[] };
    const battleBytes = new Uint8Array([
      ...Buffer.from(recorded.streams[0]!.bytes, "base64"),
      ...encodeRecord("status", 999, new TextEncoder().encode(JSON.stringify({ status: "finished" }))),
    ]);
    const ticket = { address: "https://battle.test", battle: "b1", player: "blue-1" };
    let seats = 0;
    const server = fakeServer({
      "GET /seat": (request) =>
        streamReply(seats++ === 0 ? [{ kind: "state", json: { room: "ABC123" } }] : [{ kind: "state", json: { room: null } }], {
          hold: true,
          signal: request.signal,
        }),
      "GET /rooms/ABC123?as=fighter": () => streamReply([{ kind: "state", json: { you: "seat-1", phase: { kind: "battle", ticket } } }]),
      "GET /battles/b1/briefing": () => jsonReply(sampleBriefing),
      "GET /battles/b1/stream": () => new Response(battleBytes),
      "POST /battles/b1/up": (request) => {
        const body = request.body as { seq: number; items: { id: number }[] };
        return jsonReply({ seq: body.seq, results: body.items.map((item) => ({ id: item.id, ack: { error: null, refused: [] } })) });
      },
    });
    const controller = new AbortController();
    const decisions: DecisionRecord[] = [];
    await runAgent({
      lobby: "https://lobby.test",
      credential: "0123456789abcdef0123456789abcdef",
      commander: new ScriptedCommander(),
      recorder: {
        status: async () => {},
        battleStarted: async () => "battle-row",
        decision: async (_id, record) => void decisions.push(record),
        battleEnded: async () => controller.abort(),
        instructions: async () => [],
      },
      decoderFactory: await loadDecoderFactory(),
      decisionIntervalMs: 60_000,
      log: pino({ level: "silent" }),
      signal: controller.signal,
      fetcher: server.fetcher,
      retryDelayMs: 10,
    });
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({ tick: 95, phase: "preparation", snapshot: { ownUnits: 9, enemies: expect.any(Number) } });
    // ready after its first purchases (the docs' sample since #771 opens with 70 credits: nothing bought, not ready yet)
    const orders = decisions[0]!.orders;
    expect(orders.some((order) => order.kind === "ready")).toBe(orders.some((order) => order.kind === "confirm_purchase"));
  });
});
