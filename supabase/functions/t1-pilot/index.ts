import {
  adminClient,
  handle,
  jsonResponse,
  readBody,
  requireUser,
} from "../_shared/http.ts";
import {
  createSignedUrl,
  SIGNED_PDF_URL_TTL_SECONDS,
} from "../_shared/exam-content.ts";
import { publicError } from "./errors.ts";

Deno.serve(async (request) => {
  const response = await handle(request, async () => {
    const admin = adminClient();
    const user = await requireUser(request, admin);
    const body = await readBody(request);
    const { data, error } = await admin.rpc("t1_pilot", {
      p_actor: user.id,
      p_request: body,
    });
    if (error) {
      const failure = publicError(error);
      return jsonResponse({ error: failure.error }, failure.status);
    }
    if (body.action === "guide") {
      const record = data && typeof data === "object" && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : {};
      const path = record["path"];
      if (typeof path === "string" && path !== "") {
        const url = await createSignedUrl(
          admin,
          path,
          SIGNED_PDF_URL_TTL_SECONDS,
        );
        const expiresAt = new Date(
          Date.now() + SIGNED_PDF_URL_TTL_SECONDS * 1000,
        ).toISOString();
        return jsonResponse({ data: { url, expiresAt } });
      }
    }
    return jsonResponse({ data });
  });
  response.headers.set("Cache-Control", "no-store");
  return response;
});
