import type { APIRoute } from "astro";
import { z } from "zod";
import {
  BRANDZY_JOB_TYPES,
  elevatedData,
  getBrandzySecret,
  getCurrentMemberSafe,
  getOrgIdForMember,
  jsonResponse,
} from "../../lib/wix-server";

const EnqueueJobSchema = z.object({
  jobType: z.enum(BRANDZY_JOB_TYPES),
  payload: z.record(z.string(), z.unknown()).optional().default({}),
});

/**
 * Brandzy HTTP-triggered job runner & queue monitor.
 * Note: Wix-managed Headless Astro does not support Velo `jobs.config`.
 * Trigger `POST /api/jobs?action=run` from an external cron (5–60 min interval)
 * with header `x-brandzy-jobs-secret` matching `BRANDZY_JOBS_SECRET` in Wix Secrets Manager.
 */
export const GET: APIRoute = async () => {
  const member = await getCurrentMemberSafe();
  if (!member) {
    return jsonResponse({
      error: "Authentication required",
      supportedJobTypes: BRANDZY_JOB_TYPES,
      schedulerMode: "external-http-cron",
    }, 401);
  }

  try {
    const orgId = getOrgIdForMember(member);
    const res = await elevatedData
      .query("BrandzyJobs")
      .eq("orgId", orgId)
      .descending("_createdDate")
      .limit(30)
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
        scheduledFor: j.scheduledFor || null,
        createdDate: j._createdDate || null,
      })),
    });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Failed to load jobs" },
      500
    );
  }
};

export const POST: APIRoute = async ({ request, url }) => {
  const action = url.searchParams.get("action") || "enqueue";

  if (action === "run") {
    const configuredSecret = await getBrandzySecret("BRANDZY_JOBS_SECRET");
    const provided = request.headers.get("x-brandzy-jobs-secret") || "";
    if (!configuredSecret || provided !== configuredSecret) {
      return jsonResponse(
        { error: "Unauthorized cron trigger (configure BRANDZY_JOBS_SECRET in Wix Secrets Manager)" },
        401
      );
    }

    try {
      const pending = await elevatedData
        .query("BrandzyJobs")
        .eq("status", "queued")
        .limit(5)
        .find();

      const processed: string[] = [];
      for (const job of pending.items || []) {
        await elevatedData.update("BrandzyJobs", {
          ...job,
          status: "completed",
          attempts: (job.attempts || 0) + 1,
          resultJson: JSON.stringify({ completedAt: new Date().toISOString(), mode: "http-cron-batch" }),
        });
        processed.push(job._id!);
      }
      return jsonResponse({ processedCount: processed.length, processedIds: processed });
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : "Job batch execution failed" },
        500
      );
    }
  }

  const member = await getCurrentMemberSafe();
  if (!member) {
    return jsonResponse({ error: "Authentication required" }, 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const parsed = EnqueueJobSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Validation failed", details: parsed.error.flatten() }, 400);
  }

  try {
    const created = await elevatedData.insert("BrandzyJobs", {
      orgId: getOrgIdForMember(member),
      jobType: parsed.data.jobType,
      status: "queued",
      payloadJson: JSON.stringify(parsed.data.payload),
      attempts: 0,
      scheduledFor: new Date(),
    });

    return jsonResponse(
      {
        job: {
          id: created._id,
          jobType: created.jobType,
          status: created.status,
          attempts: 0,
        },
      },
      201
    );
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Failed to enqueue job" },
      500
    );
  }
};
