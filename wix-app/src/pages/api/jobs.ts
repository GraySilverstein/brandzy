import type { APIRoute } from "astro";
import { z } from "zod";
import {
  BRANDZY_JOB_TYPES,
  elevatedData,
  getBrandzySecret,
  getCurrentMemberSafe,
  jsonResponse,
  timingSafeEqualStr,
} from "../../lib/wix-server";
import { AuthzError, requireRole, resolveTenantContext } from "../../lib/authz";
import { enqueueJob, executeJobRecord, runPendingBatch } from "../../lib/jobs-engine";

const EnqueueJobSchema = z.object({
  jobType: z.enum(BRANDZY_JOB_TYPES),
  payload: z.record(z.string(), z.unknown()).optional().default({}),
});

export const GET: APIRoute = async ({ request }) => {
  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin"]);

    const res = await elevatedData
      .query("BrandzyJobs")
      .eq("orgId", ctx.orgId)
      .descending("_createdDate")
      .limit(50)
      .find();

    return jsonResponse({
      schedulerMode: "external-http-cron",
      timeoutBudgetSeconds: 14,
      supportedJobTypes: BRANDZY_JOB_TYPES,
      jobs: (res.items || []).map((j: any) => ({
        id: j._id,
        jobType: j.jobType,
        status: j.status,
        attempts: j.attempts ?? 0,
        result: (() => {
          try {
            return j.resultJson ? JSON.parse(j.resultJson) : null;
          } catch {
            return null;
          }
        })(),
        scheduledFor: j.scheduledFor || null,
        createdDate: j._createdDate || null,
      })),
    });
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to load jobs" }, 500);
  }
};

export const POST: APIRoute = async ({ request, url }) => {
  const action = url.searchParams.get("action") || "enqueue";

  // External HTTP cron batch trigger (replaces Velo jobs.config, unavailable on Headless Astro)
  if (action === "run") {
    const configuredSecret = await getBrandzySecret("BRANDZY_JOBS_SECRET");
    const provided = request.headers.get("x-brandzy-jobs-secret") || "";
    if (!configuredSecret || !timingSafeEqualStr(provided, configuredSecret)) {
      return jsonResponse(
        { error: "Unauthorized cron trigger (configure BRANDZY_JOBS_SECRET in Wix Secrets Manager)." },
        401
      );
    }
    try {
      const outcome = await runPendingBatch(5);
      return jsonResponse(outcome);
    } catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : "Batch run failed" }, 500);
    }
  }

  const member = await getCurrentMemberSafe();
  try {
    const ctx = await resolveTenantContext(member, request.headers.get("x-organization-id"));
    requireRole(ctx, ["owner", "admin", "editor"]);

    if (action === "resume") {
      const body: any = await request.json().catch(() => ({}));
      const id = String(body?.id || "");
      if (!id) return jsonResponse({ error: "Missing job id" }, 400);
      const job: any = await elevatedData.get("BrandzyJobs", id);
      if (!job || job.orgId !== ctx.orgId) return jsonResponse({ error: "Job not found" }, 404);
      const out = await executeJobRecord(job);
      return jsonResponse({ resumed: out });
    }

    const raw = await request.json().catch(() => null);
    const parsed = EnqueueJobSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);
    }

    const created = await enqueueJob(ctx.orgId, parsed.data.jobType, {
      ...parsed.data.payload,
      ownerMemberId: ctx.memberId,
    });
    return jsonResponse(
      { job: { id: created._id, jobType: created.jobType, status: created.status, attempts: 0 } },
      201
    );
  } catch (err) {
    if (err instanceof AuthzError) return jsonResponse({ error: err.message, code: err.code }, err.status);
    return jsonResponse({ error: err instanceof Error ? err.message : "Failed to enqueue job" }, 500);
  }
};
