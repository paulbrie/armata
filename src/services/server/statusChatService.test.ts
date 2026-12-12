import { describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ForbiddenError } from "@/lib/errors";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));
vi.mock("@/lib/auth/super-admin", () => ({ isSuperAdmin: (email: string) => email === "owner@example.com" }));

const chat = await import("@/services/server/statusChatService");

const owner = { email: "owner@example.com" };

describe("statusChatService (#945)", () => {
  it("is the super admins' only: not another account, not a super admin viewing as one", async () => {
    await expect(chat.postOwnerLine({ email: "someone@example.com" }, "hello")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(chat.chatThread({ email: "someone@example.com" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      chat.chatThread({ email: "user@example.com", impersonator: { sub: "00000000-0000-4000-8000-000000000001", email: "owner@example.com" } }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("the owner's lines reach the agent once, its answers follow in the thread", async () => {
    const first = await chat.postOwnerLine(owner, "  How is run B doing? ");
    expect(first).toMatchObject({ author: "owner", body: "How is run B doing?", readAt: null });
    const taken = await chat.takeOwnerLines();
    expect(taken.map((line) => line.id)).toEqual([first.id]);
    expect(taken[0]!.readAt).not.toBeNull();
    expect(await chat.takeOwnerLines()).toEqual([]);
    const answer = await chat.postAgentLine("25 of 60 at generation 20.");
    const thread = await chat.chatThread(owner);
    expect(thread.map((line) => [line.author, line.body])).toEqual([
      ["owner", "How is run B doing?"],
      ["claude", "25 of 60 at generation 20."],
    ]);
    expect((await chat.chatThread(owner, first.id)).map((line) => line.id)).toEqual([answer.id]);
    expect((await chat.latestLines(1)).map((line) => line.id)).toEqual([answer.id]);
  });
});
