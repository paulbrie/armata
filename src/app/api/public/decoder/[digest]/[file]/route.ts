import { connection } from "next/server";
import { withRoute } from "@/lib/api/route";
import { NotFoundError } from "@/lib/errors";
import { decoderFile } from "@/services/server/liveDecoderFilesService";

/** #945, anyone (the pages' battle workers): one file of a decoder version (immutable: a version's files never change). */
export const GET = withRoute(async (_request, ctx: RouteContext<"/api/public/decoder/[digest]/[file]">) => {
  await connection();
  const { digest, file } = await ctx.params;
  if (!/^[0-9a-f]{16}$/.test(digest) || !/^[A-Za-z_]+(\.d)?\.(js|ts|wasm)$/.test(file)) throw new NotFoundError("No such decoder file");
  const served = decoderFile(digest, file);
  return new Response(new Uint8Array(served.body), {
    headers: { "content-type": served.contentType, "cache-control": "public, max-age=31536000, immutable" },
  });
});
