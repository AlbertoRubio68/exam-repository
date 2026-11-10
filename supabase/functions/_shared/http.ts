import {
  createClient,
  type SupabaseClient,
  type User,
} from "https://esm.sh/@supabase/supabase-js@2";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export function errorResponse(
  message: string,
  status: number,
  code?: string,
): Response {
  return jsonResponse({ error: { code, message } }, status);
}

export async function readBody(
  request: Request,
): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new Error("invalid body");
    }
    return body as Record<string, unknown>;
  } catch {
    throw new HttpError(
      "El cuerpo de la petición no es válido.",
      400,
      "INVALID_BODY",
    );
  }
}

export function requiredString(
  body: Record<string, unknown>,
  key: string,
): string {
  const value = body[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new HttpError(`Falta el campo ${key}.`, 400, "INVALID_INPUT");
  }
  return value.trim();
}

export function httpMethod(request: Request): Response | null {
  if (request.method === "OPTIONS")
    return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST")
    return errorResponse("Método no permitido.", 405, "METHOD_NOT_ALLOWED");
  return null;
}

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

export function adminClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceRoleKey)
    throw new Error("Supabase server configuration is incomplete.");
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function requireUser(
  request: Request,
  admin: SupabaseClient,
): Promise<User> {
  const authorization = request.headers.get("Authorization");
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token)
    throw new HttpError(
      "Se requiere una sesión activa.",
      401,
      "UNAUTHENTICATED",
    );
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user)
    throw new HttpError("La sesión no es válida.", 401, "UNAUTHENTICATED");
  return data.user;
}

export async function handle(
  request: Request,
  operation: () => Promise<Response>,
): Promise<Response> {
  const methodResponse = httpMethod(request);
  if (methodResponse) return methodResponse;
  try {
    return await operation();
  } catch (error) {
    if (error instanceof HttpError)
      return errorResponse(error.message, error.status, error.code);
    console.error(error);
    return errorResponse(
      "No se ha podido completar la operación.",
      500,
      "INTERNAL_ERROR",
    );
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}
