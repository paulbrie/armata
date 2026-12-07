import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NetworksExportSchema, NetworksImportResponseSchema } from "@/schemas/api/admin-networks";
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

/** Such a file from another server: the networks not here yet. */
export const POST = withRoute(async (request) => {
  const session = await requireSession();
  const file = await parseJsonBody(request, NetworksExportSchema);
  return jsonResponse(NetworksImportResponseSchema, await importNetworks(session, file));
});
