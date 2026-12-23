import {
  elevatedData,
  type ElevatedDataClient,
  type ServerMember,
} from "./wix-server";

export type BrandzyRole = "owner" | "admin" | "editor" | "viewer";

export interface TenantContext {
  memberId: string;
  orgId: string;
  role: BrandzyRole;
  orgName: string;
}

export class AuthzError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "AuthzError";
    this.status = status;
    this.code = code;
  }
}

/**
 * Resolves the authoritative tenant context strictly from server-side identity
 * and `BrandzyMemberships`.
 *
 * SECURITY RULE: Never trust a client-supplied `X-Organization-Id`. If provided,
 * we verify an active membership record exists for `(member.id, requestedOrgId)`;
 * otherwise we fail closed with 403 CROSS_TENANT_FORBIDDEN.
 */
export async function resolveTenantContext(
  member: ServerMember | null,
  requestedOrgId?: string | null,
  dataClient: ElevatedDataClient = elevatedData
): Promise<TenantContext> {
  if (!member?.id) {
    throw new AuthzError(401, "UNAUTHENTICATED", "Authentication required");
  }

  const trimmedReq = (requestedOrgId || "").trim();

  if (trimmedReq) {
    const match = await dataClient
      .query("BrandzyMemberships")
      .eq("memberId", member.id)
      .eq("orgId", trimmedReq)
      .eq("status", "active")
      .limit(1)
      .find();
    const row: any = match.items?.[0];
    if (!row) {
      throw new AuthzError(
        403,
        "CROSS_TENANT_FORBIDDEN",
        "You do not have active membership in the requested organization."
      );
    }
    let orgName = trimmedReq;
    try {
      const orgRes = await dataClient
        .query("BrandzyOrganizations")
        .eq("slug", trimmedReq)
        .limit(1)
        .find();
      if (orgRes.items?.[0]?.name) orgName = String(orgRes.items[0].name);
    } catch {
      // keep orgId fallback
    }
    return {
      memberId: member.id,
      orgId: trimmedReq,
      role: (row.role || "viewer") as BrandzyRole,
      orgName,
    };
  }

  // No explicit org requested: resolve first active membership, or auto-provision personal org
  const existing = await dataClient
    .query("BrandzyMemberships")
    .eq("memberId", member.id)
    .eq("status", "active")
    .limit(1)
    .find();

  if (existing.items?.[0]) {
    const row: any = existing.items[0];
    return {
      memberId: member.id,
      orgId: String(row.orgId),
      role: (row.role || "owner") as BrandzyRole,
      orgName: String(row.orgName || row.orgId),
    };
  }

  // Idempotent personal org provisioning
  const personalOrgId = `org_${member.id}`;
  const defaultName = member.displayName ? `${member.displayName}'s Workspace` : "Brandzy Workspace";
  try {
    await dataClient.insert("BrandzyOrganizations", {
      name: defaultName,
      ownerMemberId: member.id,
      slug: personalOrgId,
      currency: "INR",
      region: "IN",
      planKey: "discovery",
      status: "active",
      settingsJson: JSON.stringify({ approvalRequired: true, displayCurrency: "INR" }),
    });
  } catch {
    // Non-fatal if created concurrently
  }

  await dataClient.insert("BrandzyMemberships", {
    membershipKey: `${personalOrgId}:${member.id}`,
    orgId: personalOrgId,
    memberId: member.id,
    role: "owner",
    status: "active",
    invitedBy: member.id,
  });

  return {
    memberId: member.id,
    orgId: personalOrgId,
    role: "owner",
    orgName: defaultName,
  };
}

/** Verifies caller holds one of the allowed roles in the resolved organization. */
export function requireRole(ctx: TenantContext, allowed: BrandzyRole[]): void {
  if (!allowed.includes(ctx.role)) {
    throw new AuthzError(
      403,
      "INSUFFICIENT_ROLE",
      `Role '${ctx.role}' is not permitted for this action.`
    );
  }
}

/** Enforces that a fetched record strictly belongs to the caller's organization. */
export function assertTenantRecord<T extends { orgId?: string }>(
  record: T | null | undefined,
  ctx: TenantContext,
  entityName = "Record"
): T {
  if (!record || record.orgId !== ctx.orgId) {
    throw new AuthzError(404, "NOT_FOUND", `${entityName} not found.`);
  }
  return record;
}

/**
 * Org-scoped 24h idempotency lookup/save backed by `BrandzyIdempotencyKeys`.
 */
export async function checkIdempotency(
  orgId: string,
  endpoint: string,
  key: string | null,
  dataClient: ElevatedDataClient = elevatedData
): Promise<{ hit: true; statusCode: number; body: unknown } | { hit: false; scopedKey: string | null }> {
  const cleanKey = (key || "").trim();
  if (!cleanKey) return { hit: false, scopedKey: null };
  const scopedKey = `${orgId}:${endpoint}:${cleanKey}`;
  const res = await dataClient
    .query("BrandzyIdempotencyKeys")
    .eq("scopedKey", scopedKey)
    .limit(1)
    .find();
  const row: any = res.items?.[0];
  if (!row) return { hit: false, scopedKey };
  if (row.expiresAt && new Date(row.expiresAt).getTime() < Date.now()) {
    return { hit: false, scopedKey };
  }
  try {
    return { hit: true, statusCode: Number(row.statusCode || 200), body: JSON.parse(row.responseJson || "{}") };
  } catch {
    return { hit: false, scopedKey };
  }
}

export async function saveIdempotency(
  orgId: string,
  endpoint: string,
  scopedKey: string | null,
  statusCode: number,
  responseBody: unknown,
  dataClient: ElevatedDataClient = elevatedData
): Promise<void> {
  if (!scopedKey) return;
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await dataClient.insert("BrandzyIdempotencyKeys", {
    scopedKey,
    orgId,
    endpoint,
    statusCode,
    responseJson: JSON.stringify(responseBody),
    expiresAt,
  });
}
