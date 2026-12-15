import {
  adminClient,
  handle,
  jsonResponse,
  readBody,
  requireUser,
} from "../_shared/http.ts";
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
    return jsonResponse({ data });
  });
  response.headers.set("Cache-Control", "no-store");
  return response;
});
