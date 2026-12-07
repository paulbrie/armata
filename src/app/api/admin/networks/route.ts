import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { ValidationError } from "@/lib/errors";
import {
  IMPORT_BODY_MAX_BYTES,
  NetworksExportSchema,
  NetworksImportRequestSchema,
  NetworksImportResponseSchema,
} from "@/schemas/api/admin-networks";
import { exportNetworks, importNetworks } from "@/services/server/networksTransferService";

/** Super admins (#441): every kept network, as a file to take to another server. */
export const GET = withRoute(async () => {
  const session = await requireSession();
  const file = await exportNetworks(session);
  const name = `armata-networks-${file.exportedAt.slice(0, 10)}.json`;
  return jsonResponse(NetworksExportSchema, file, {
    headers: { "cache-control": "no-store", "content-disposition": `attachment; filename="${name}"` },
  });
});

/**
 * Such a file from another server, or a part of it (the page sends a large one in parts, #446): the networks not here
 * yet. A body over the proxy's buffer would arrive cut, so it's refused for what it is, not as "not JSON".
 */
export const POST = withRoute(async (request) => {
  const session = await requireSession();
  if (Number(request.headers.get("content-length") ?? 0) > IMPORT_BODY_MAX_BYTES) {
    throw new ValidationError(`An import part may be ${IMPORT_BODY_MAX_BYTES / 1024 / 1024} MB at most: import the file from the Users page, which sends it in parts`);
  }
  const file = await parseJsonBody(request, NetworksImportRequestSchema);
  return jsonResponse(NetworksImportResponseSchema, await importNetworks(session, file));
});
