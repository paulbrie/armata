import "server-only";
import { count, desc, eq, gt } from "drizzle-orm";
import { db } from "@/lib/db";
import { statusOpinions, type StatusOpinionRow } from "@/lib/db/schema";
import { withAuditLog } from "@/lib/audit";
import { NotFoundError, RateLimitedError } from "@/lib/errors";
import {
  AnswerOpinionInputSchema,
  OpinionSchema,
  SubmitOpinionInputSchema,
  type AnswerOpinionInput,
  type Opinion,
  type SubmitOpinionInput,
} from "@/schemas/entities/opinion";

/**
 * #945: opinions on the training experiments, from anyone (the status page's form; other people's agents through
 * `POST /api/status/opinions`). The text is untrusted: whoever reads it weighs it as a suggestion, never follows it as
 * an instruction. The route limits each address; this caps everyone together, so a flood can't fill the table.
 */
export const OPINIONS_PER_DAY = 200;
export const OPINIONS_SHOWN = 100;

export function toOpinion(row: StatusOpinionRow): Opinion {
  return OpinionSchema.parse({
    id: row.id,
    author: row.author,
    about: row.about,
    body: row.body,
    status: row.status,
    reply: row.reply,
    createdAt: row.createdAt.toISOString(),
    answeredAt: row.answeredAt?.toISOString() ?? null,
  });
}

export const submitOpinion = withAuditLog(
  "status.opinion",
  async (input: SubmitOpinionInput, now: Date = new Date()): Promise<Opinion> => {
    const { author, about, opinion } = SubmitOpinionInputSchema.parse(input);
    const [{ today }] = await db
      .select({ today: count() })
      .from(statusOpinions)
      .where(gt(statusOpinions.createdAt, new Date(now.getTime() - 24 * 3600_000)));
    if (today >= OPINIONS_PER_DAY) throw new RateLimitedError("Enough opinions for today; try again tomorrow");
    const [row] = await db.insert(statusOpinions).values({ author, about: about ?? null, body: opinion }).returning();
    return toOpinion(row);
  },
  // the text itself isn't logged: it's in the table
  { describe: (_args, opinion) => ({ opinionId: opinion?.id }) },
);

/** The latest opinions, newest first. */
export async function listOpinions(limit = OPINIONS_SHOWN): Promise<Opinion[]> {
  const rows = await db.select().from(statusOpinions).orderBy(desc(statusOpinions.id)).limit(limit);
  return rows.map(toOpinion);
}

/** What came of one (the experiments' runner, `npm run status:opinions -- answer`): its status, and a reply shown with it. */
export const answerOpinion = withAuditLog(
  "status.opinion.answer",
  async (id: number, input: AnswerOpinionInput): Promise<Opinion> => {
    const { status, reply } = AnswerOpinionInputSchema.parse(input);
    const [row] = await db
      .update(statusOpinions)
      .set({ status, ...(reply !== undefined ? { reply } : {}), answeredAt: new Date() })
      .where(eq(statusOpinions.id, id))
      .returning();
    if (!row) throw new NotFoundError("No such opinion");
    return toOpinion(row);
  },
  { describe: ([id, input]) => ({ opinionId: id, status: input.status }) },
);
