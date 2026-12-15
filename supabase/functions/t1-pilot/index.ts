import { adminClient, handle, jsonResponse, readBody, requireUser } from "../_shared/http.ts";

Deno.serve((request) => handle(request, async () => {
  const admin = adminClient();
  const user = await requireUser(request, admin);
  const body = await readBody(request);
  const action = body.action;
  const { data: access, error: accessError } = await admin.schema("exam_private").from("pilot_access")
    .select("active").eq("user_id", user.id).maybeSingle();
  if (accessError || access?.active !== true) return jsonResponse({ error: "PILOT_ACCESS_REQUIRED" }, 403);

  const rpc: Record<string, { name: string; args: Record<string, unknown> }> = {
    start_exam: { name: "start_untimed_exam", args: { p_user_id: user.id, p_topic_key: "tema-1-general", p_size: body.size, p_allow_seen: body.allowSeen === true } },
    start_study: { name: "start_study", args: { p_user_id: user.id, p_size: body.size, p_allow_seen: body.allowSeen === true } },
    view: { name: "view_question", args: { p_user_id: user.id, p_attempt: body.attemptId, p_ordinal: body.ordinal, p_presentation: body.presentationId } },
    save: { name: "save_response", args: { p_user_id: user.id, p_attempt: body.attemptId, p_ordinal: body.ordinal, p_option: body.selectedOption, p_revision: body.revision } },
    check: { name: "check_study", args: { p_user_id: user.id, p_attempt: body.attemptId, p_ordinal: body.ordinal, p_option: body.selectedOption } },
    restore: { name: "restore_attempt", args: { p_user_id: user.id, p_attempt: body.attemptId } },
    latest: { name: "latest_result", args: { p_user_id: user.id, p_topic: "tema-1-general", p_mode: body.mode } },
    submit: { name: "submit_owned", args: { p_user_id: user.id, p_attempt_id: body.attemptId } },
  };
  const operation = rpc[String(action)];
  if (!operation) return jsonResponse({ error: "UNKNOWN_ACTION" }, 400);
  const { data, error } = await admin.schema("exam_private").rpc(operation.name, operation.args);
  if (error) return jsonResponse({ error: error.message }, error.code === "P0001" ? 409 : 400);
  if (action === "start_exam" && Array.isArray(data) && data.length > 0) {
    const { data: restored, error: restoreError } = await admin.schema("exam_private").rpc("restore_attempt", {
      p_user_id: user.id,
      p_attempt: data[0].attempt_id,
    });
    if (restoreError) return jsonResponse({ error: "ATTEMPT_RESTORE_FAILED" }, 500);
    return jsonResponse({ data: restored });
  }
  return jsonResponse({ data });
}));
