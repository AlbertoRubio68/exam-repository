import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const BUCKET = "exam-content";
const GUIDE_STORAGE_PATH = "guides/guia-estudi-agentrural.pdf";
const SIGNED_URL_TTL_SECONDS = 60 * 60;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

type VersionRow = {
  content_path: string;
  pdf_path: string | null;
  checksum: string | null;
};

type ExamContent = {
  examId: string;
  title: string;
  pdfUrl: string;
  studyPdfUrl?: string;
  questions: unknown[];
};

function response(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readExamContent(value: unknown): ExamContent | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.examId !== "string" ||
    typeof value.title !== "string" ||
    typeof value.pdfUrl !== "string" ||
    !Array.isArray(value.questions)
  ) {
    return null;
  }
  return {
    examId: value.examId,
    title: value.title,
    pdfUrl: value.pdfUrl,
    studyPdfUrl:
      typeof value.studyPdfUrl === "string" ? value.studyPdfUrl : undefined,
    questions: value.questions,
  };
}

function bearerToken(request: Request): string | null {
  const header = request.headers.get("Authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match?.[1] ?? null;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return response({ error: "method_not_allowed" }, 405);
  }

  const token = bearerToken(request);
  if (!token) {
    return response({ error: "unauthorized" }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error("Missing Supabase function configuration");
    return response({ error: "service_unavailable" }, 503);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const {
    data: { user },
    error: userError,
  } = await userClient.auth.getUser(token);
  if (userError || !user) {
    return response({ error: "unauthorized" }, 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return response({ error: "invalid_json" }, 400);
  }
  const examId =
    isRecord(body) && typeof body.examId === "string" ? body.examId : "";
  if (!ID_PATTERN.test(examId)) {
    return response({ error: "invalid_exam_id" }, 400);
  }

  const { data: entitled, error: entitlementError } = await userClient.rpc(
    "has_current_entitlement",
    { p_exam_id: examId },
  );
  if (entitlementError) {
    console.error("Entitlement lookup failed", entitlementError.message);
    return response({ error: "service_unavailable" }, 503);
  }
  if (entitled !== true) {
    return response({ error: "forbidden" }, 403);
  }

  const { data: catalogItem, error: catalogError } = await userClient
    .from("exam_catalog")
    .select("id")
    .eq("id", examId)
    .eq("available", true)
    .maybeSingle();
  if (catalogError) {
    console.error("Catalog lookup failed", catalogError.message);
    return response({ error: "service_unavailable" }, 503);
  }
  if (!catalogItem) {
    return response({ error: "not_found" }, 404);
  }

  const { data: version, error: versionError } = await adminClient
    .from("exam_versions")
    .select("content_path,pdf_path,checksum")
    .eq("exam_id", examId)
    .eq("is_current", true)
    .maybeSingle<VersionRow>();
  if (versionError) {
    console.error("Version lookup failed", versionError.message);
    return response({ error: "service_unavailable" }, 503);
  }
  if (!version) {
    return response({ error: "not_found" }, 404);
  }

  const { data: contentBlob, error: contentError } = await adminClient.storage
    .from(BUCKET)
    .download(version.content_path);
  if (contentError || !contentBlob) {
    console.error(
      "Content download failed",
      contentError?.message ?? "empty response",
    );
    return response({ error: "service_unavailable" }, 503);
  }

  let content: ExamContent | null;
  try {
    content = readExamContent(JSON.parse(await contentBlob.text()));
  } catch {
    content = null;
  }
  if (!content) {
    console.error("Stored exam content does not match ExamConfig");
    return response({ error: "service_unavailable" }, 503);
  }

  const pdfPath = version.pdf_path ?? GUIDE_STORAGE_PATH;
  const [
    { data: pdfUrl, error: pdfError },
    { data: studyPdfUrl, error: studyPdfError },
  ] = await Promise.all([
    adminClient.storage
      .from(BUCKET)
      .createSignedUrl(pdfPath, SIGNED_URL_TTL_SECONDS),
    adminClient.storage
      .from(BUCKET)
      .createSignedUrl(GUIDE_STORAGE_PATH, SIGNED_URL_TTL_SECONDS),
  ]);
  if (
    pdfError ||
    studyPdfError ||
    !pdfUrl?.signedUrl ||
    !studyPdfUrl?.signedUrl
  ) {
    console.error("Signed URL creation failed");
    return response({ error: "service_unavailable" }, 503);
  }

  return response(
    {
      ...content,
      examId,
      pdfUrl: pdfUrl.signedUrl,
      studyPdfUrl: studyPdfUrl.signedUrl,
    },
    200,
  );
});
