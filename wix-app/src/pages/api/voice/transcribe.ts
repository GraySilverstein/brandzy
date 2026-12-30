import type { APIRoute } from "astro";
import { elevatedData, getBrandzySecret, getCurrentMemberSafe, jsonResponse } from "../../../lib/wix-server";
import { AuthzError, requireRole, resolveTenantContext } from "../../../lib/authz";
import { transcribeWithSarvam } from "../../../lib/sarvam-voice";

/**
 * POST /api/voice/transcribe
 * Supports multipart/form-data (`file`, `consent`, optional `languageHint`, optional `durationSeconds`)
 * Auto-detects Indian languages & code-switching when `languageHint` is omitted.
 */
export const POST: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin", "editor"]);

    let bytes = new Uint8Array(0);
    let fileName = "voice.webm";
    let consentGranted = false;
    let languageHint = "";
    let durationSeconds: number | undefined;

    const ct = request.headers.get("content-type") || "";
    if (ct.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (file instanceof File) {
        bytes = new Uint8Array(await file.arrayBuffer());
        fileName = file.name || fileName;
      }
      consentGranted = String(form.get("consent") || "").toLowerCase() === "true";
      languageHint = String(form.get("languageHint") || "");
      const durRaw = form.get("durationSeconds");
      if (durRaw !== null && durRaw !== "") durationSeconds = Number(durRaw);
    } else {
      return jsonResponse({ error: "Expected multipart/form-data with audio 'file' field." }, 400);
    }

    const apiKey = await getBrandzySecret("SARVAM_API_KEY");
    const result = await transcribeWithSarvam({
      bytes,
      fileName,
      consentGranted,
      durationSeconds,
      languageHint,
      apiKey,
    });

    if (result.httpStatus === 200 && result.body.transcript) {
      await elevatedData.insert("BrandzyConversations", {
        orgId: ctx.orgId,
        ownerMemberId: ctx.memberId,
        title: `Voice note (${result.body.languageCode})`,
        mode: "voice_transcript",
        messagesJson: JSON.stringify([
          { role: "user", text: result.body.transcript, languageCode: result.body.languageCode, at: new Date().toISOString() },
        ]),
        status: "active",
      });
    }

    return jsonResponse(result.body, result.httpStatus);
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Voice transcription error" }, 500);
  }
};
