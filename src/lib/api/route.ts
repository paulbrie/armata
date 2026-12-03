import "server-only";
import { unstable_rethrow } from "next/navigation";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { logger } from "@/lib/logger";
import { AppError, ValidationError } from "@/lib/errors";
import type { ApiErrorBody, ApiIssue } from "@/schemas/api/common";

/** The JSON error body every failure uses (mirrors ApiErrorBodySchema). */
export function errorBody(code: string, message: string, issues?: ApiIssue[]): ApiErrorBody {
  return { error: issues?.length ? { code, message, issues } : { code, message } };
}

export function errorResponse(error: unknown): NextResponse<ApiErrorBody> {
  if (error instanceof ValidationError) {
    return NextResponse.json(errorBody(error.code, error.message, error.issues), { status: error.status });
  }
  if (error instanceof AppError) {
    return NextResponse.json(errorBody(error.code, error.message), { status: error.status });
  }
  logger.error({ err: error }, "unhandled route error");
  return NextResponse.json(errorBody("internal_error", "Something went wrong"), { status: 500 });
}

function toIssues(error: z.ZodError): ApiIssue[] {
  return error.issues.map((issue) => ({ path: issue.path.map(String).join("."), message: issue.message }));
}

/** Parses the JSON body with the shared schema; a 400 ValidationError on bad JSON or bad shape. */
export async function parseJsonBody<S extends z.ZodType>(request: Request, schema: S): Promise<z.output<S>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ValidationError("Request body must be JSON");
  }
  const result = schema.safeParse(body);
  if (!result.success) throw new ValidationError("Invalid input", toIssues(result.error));
  return result.data;
}

export function parseSearchParams<S extends z.ZodType>(request: NextRequest, schema: S): z.output<S> {
  const result = schema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!result.success) throw new ValidationError("Invalid query", toIssues(result.error));
  return result.data;
}

/** Validates the response against its schema too, so the contract can't drift silently. */
export function jsonResponse<S extends z.ZodType>(schema: S, data: z.input<S>, init?: ResponseInit): NextResponse<z.output<S>> {
  return NextResponse.json(schema.parse(data), init);
}

type Handler<Ctx> = (request: NextRequest, context: Ctx) => Promise<Response>;

/**
 * Wraps a route handler: thrown AppErrors become their JSON error, anything else a logged 500.
 * Next's own control-flow errors (prerender bail-out, redirect(), notFound()) are rethrown to Next.
 */
export function withRoute<Ctx = unknown>(handler: Handler<Ctx>): Handler<Ctx> {
  return async (request, context) => {
    try {
      return await handler(request, context);
    } catch (error) {
      unstable_rethrow(error);
      return errorResponse(error);
    }
  };
}
