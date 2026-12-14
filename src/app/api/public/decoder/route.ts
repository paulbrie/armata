import { connection } from "next/server";
import { z } from "zod";
import { jsonResponse, withRoute } from "@/lib/api/route";
import { currentDecoder } from "@/services/server/liveDecoderFilesService";

const CurrentDecoderSchema = z.object({ digest: z.string().nullable() });

/** #945, anyone (the pages' battle workers): armata.game's current decoder's version, its files at /api/public/decoder/<digest>/. */
export const GET = withRoute(async () => {
  await connection();
  return jsonResponse(CurrentDecoderSchema, { digest: await currentDecoder() }, { headers: { "cache-control": "no-store" } });
});
