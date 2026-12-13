import { describe, expect, it } from "vitest";
import { ANNOTATIONS_MAX, ANNOTATION_TEXT_MAX, WatcherBoard, annotationText } from "@/lib/armata/annotations";
import { BattleConnection } from "@/lib/armata/battle";
import { fakeServer, jsonReply } from "@/lib/armata/fake-server.test-helper";

const CREDENTIAL = "0123456789abcdef0123456789abcdef";
const ticket = { address: "https://battle.test/", battle: "b1", player: "blue-1", side: "blue" };

describe("the watchers' notes (#945, armata.game's annotations for watchers)", () => {
  it("sends only what changed, and takes down what's no longer wanted", () => {
    const board = new WatcherBoard();
    const engage = { id: "unit-3", text: "engage T-90M #7", unit: 3, to: { unit: 7 } };
    const back = { id: "unit-4", text: "fall back", unit: 4 };
    const post = (wanted: Parameters<WatcherBoard["next"]>[0]) => {
      const change = board.next(wanted);
      if (change) board.posted(change);
      return change;
    };
    expect(post([engage, back])).toEqual({ set: [engage, back], clear: [] });
    // the same again: nothing to post
    expect(post([engage, back])).toBeNull();
    // one changed, one gone
    const moved = { id: "unit-3", text: "go: middle zone", unit: 3 };
    expect(post([moved])).toEqual({ set: [moved], clear: ["unit-4"] });
    expect(post([])).toEqual({ set: [], clear: ["unit-3"] });
  });

  it("asks again for a change the server didn't take (refused, or lost on the way)", () => {
    const board = new WatcherBoard();
    const plan = { id: "plan", text: "Plan: hold the middle", at: [0, 0] as const };
    expect(board.next([plan])).toEqual({ set: [plan], clear: [] });
    // never posted: the same notes are a change still
    expect(board.next([plan])).toEqual({ set: [plan], clear: [] });
    board.posted({ set: [plan], clear: [] });
    expect(board.next([plan])).toBeNull();
  });

  it("keeps to the server's limits: 12 up at once, a line of 80 characters, one place each", () => {
    const board = new WatcherBoard();
    const many = Array.from({ length: ANNOTATIONS_MAX + 5 }, (_, i) => ({ id: `unit-${i}`, text: `note ${i}`, unit: i }));
    expect(board.next(many)!.set.map((note) => note.id)).toEqual(many.slice(0, ANNOTATIONS_MAX).map((note) => note.id));
    const long = { id: "commander", text: `Commander:\n${"x".repeat(200)}`, at: [100, 200] as const };
    const change = new WatcherBoard().next([long, { id: "nowhere", text: "lost" }, { id: "both", text: "two places", unit: 1, at: [0, 0] as const }, { id: "blank", text: "   ", unit: 2 }])!;
    expect(change.set.map((note) => note.id)).toEqual(["commander"]);
    expect(change.set[0]!.text).toHaveLength(ANNOTATION_TEXT_MAX);
    expect(annotationText("  a \n b  ")).toBe("a b");
  });

  it("posts them to the battle server as the agent, and answers a refusal or a failure rather than throwing", async () => {
    const { fetcher, requests } = fakeServer({ "POST /battles/b1/annotate": () => jsonReply({ ok: true }) });
    const battle = new BattleConnection(ticket, CREDENTIAL, fetcher);
    const set = [{ id: "unit-3", text: "engage T-90M #7", unit: 3, to: { unit: 7 } }];
    await expect(battle.annotate({ set, clear: ["unit-4"] })).resolves.toEqual({ ok: true });
    expect(requests[0]).toMatchObject({ method: "POST", url: "https://battle.test/battles/b1/annotate", player: CREDENTIAL, body: { share: true, set, clear: ["unit-4"] } });

    const refusing = fakeServer({ "POST /battles/b1/annotate": () => jsonReply({ refused: "rate" }, 429) });
    await expect(new BattleConnection(ticket, CREDENTIAL, refusing.fetcher).annotate({ set, clear: [] })).resolves.toEqual({ refused: "rate" });

    const failing = async () => {
      throw new Error("the battle server went away");
    };
    await expect(new BattleConnection(ticket, CREDENTIAL, failing).annotate({ set, clear: [] })).resolves.toEqual({ refused: "the battle server went away" });
  });
});
