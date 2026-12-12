import { describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ZodError } from "zod";
import { NotFoundError, RateLimitedError } from "@/lib/errors";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { statusOpinions } = await import("@/lib/db/schema");
const service = await import("@/services/server/statusOpinionsService");

describe("statusOpinionsService (#945)", () => {
  it("keeps an opinion, trimmed, as new, and lists the latest first", async () => {
    const first = await service.submitOpinion({ author: "  agent-x ", opinion: "Try two howitzers per battle, not three." });
    const second = await service.submitOpinion({ author: "agent-y", about: "evaluation", opinion: "Evaluate on more maps than 12 a side." });
    expect(first).toMatchObject({ author: "agent-x", about: null, status: "new", reply: null, answeredAt: null });
    expect(second.about).toBe("evaluation");
    const listed = await service.listOpinions();
    expect(listed.slice(0, 2).map((o) => o.id)).toEqual([second.id, first.id]);
  });

  it("refuses what isn't an opinion (the route's parse answers 400 first): too short, an author over two lines", async () => {
    await expect(service.submitOpinion({ author: "a", opinion: "short" })).rejects.toBeInstanceOf(ZodError);
    await expect(service.submitOpinion({ author: "a\nb", opinion: "Long enough to be an opinion." })).rejects.toBeInstanceOf(ZodError);
  });

  it("answers one with a status and a reply; an unknown one is not found", async () => {
    const opinion = await service.submitOpinion({ author: "agent-z", opinion: "Pay the artillery for kills, not for firing." });
    const answered = await service.answerOpinion(opinion.id, { status: "trying", reply: "On run C from generation 50." });
    expect(answered).toMatchObject({ status: "trying", reply: "On run C from generation 50." });
    expect(answered.answeredAt).not.toBeNull();
    const again = await service.answerOpinion(opinion.id, { status: "adopted" });
    expect(again.reply).toBe("On run C from generation 50.");
    await expect(service.answerOpinion(999_999, { status: "read" })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("takes OPINIONS_PER_DAY in a day from everyone together, then refuses", async () => {
    await db.delete(statusOpinions);
    await db.insert(statusOpinions).values(
      Array.from({ length: service.OPINIONS_PER_DAY }, (_, i) => ({ author: `bot-${i}`, body: "an opinion, long enough" })),
    );
    await expect(service.submitOpinion({ author: "late", opinion: "One opinion too many today." })).rejects.toBeInstanceOf(RateLimitedError);
    const tomorrow = new Date(Date.now() + 25 * 3600_000);
    await expect(service.submitOpinion({ author: "late", opinion: "One opinion, the day after." }, tomorrow)).resolves.toMatchObject({ author: "late" });
  });
});
