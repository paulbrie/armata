/**
 * Boot checks (Node runtime): parse the environment, and exit if it's invalid (Next would only log a
 * failed hook and keep serving errors); in development, validate and print the access table.
 */
export async function registerNode(): Promise<void> {
  let env: (typeof import("@/lib/env"))["env"];
  try {
    ({ env } = await import("@/lib/env"));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
  if (env.NODE_ENV !== "development") return;

  const { logger } = await import("@/lib/logger");
  const { describeRoutesTable, routesTable, validateRoutesTable } = await import("@/routes-control");
  const { errors, warnings } = validateRoutesTable(routesTable);
  const log = logger.child({ module: "routes-control" });

  for (const warning of warnings) log.warn(warning);
  if (errors.length) {
    for (const error of errors) log.error(error);
    throw new Error(`routes-control.ts has ${errors.length} error(s), see above`);
  }
  log.info({ routes: describeRoutesTable(routesTable) }, `access table: ${routesTable.length} routes`);
}
