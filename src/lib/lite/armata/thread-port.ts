/**
 * #946: a battle worker's port for the lead (`PortLike`) over a thread that can die (`npm run lite:train`'s Node game
 * threads). A dead thread answers nothing, and the lead would wait for its battle for ever: once it's said to be dead,
 * the battle it was playing and any it's handed later fail at once, so the lead stops the generation with that error.
 * Pure: the script wires `post` to the thread's port and calls `receive` / `died` from its events.
 */
import type { PortLike } from "../protocol";
import type { FromArmataWorker, ToArmataWorker } from "./protocol";

export interface ThreadPort {
  port: PortLike;
  /** what the thread said, for the lead */
  receive(data: FromArmataWorker): void;
  /** the thread is gone (`why`: its error, its exit code): its battles fail */
  died(why: string): void;
}

export function threadPort(post: (message: ToArmataWorker) => void, close: () => void): ThreadPort {
  let handler: ((event: MessageEvent) => void) | null = null;
  /** the battle it plays now (the lead hands a worker one at a time) */
  let playing: number | null = null;
  let dead: string | null = null;
  // later, as a worker answers: never inside the lead's own call
  const fail = (id: number, why: string) =>
    queueMicrotask(() => handler?.({ data: { type: "error", id, message: `a game thread died: ${why}` } satisfies FromArmataWorker } as MessageEvent));

  return {
    port: {
      postMessage(message) {
        const sent = message as ToArmataWorker;
        if (sent.type === "play") {
          if (dead !== null) return fail(sent.id, dead);
          playing = sent.id;
        }
        post(sent);
      },
      get onmessage() {
        return handler;
      },
      set onmessage(next) {
        handler = next;
      },
      close,
    },
    receive(data) {
      if ((data.type === "played" || data.type === "error") && data.id === playing) playing = null;
      handler?.({ data } as MessageEvent);
    },
    died(why) {
      if (dead !== null) return;
      dead = why;
      if (playing !== null) fail(playing, why);
      playing = null;
    },
  };
}
