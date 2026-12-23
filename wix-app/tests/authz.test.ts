import { describe, it, expect } from "vitest";
import {
  AuthzError,
  assertTenantRecord,
  checkIdempotency,
  requireRole,
  resolveTenantContext,
  saveIdempotency,
} from "../src/lib/authz";
import { createInMemoryDataClient } from "./in-memory-wix";

const alice = { id: "mem_alice", loginEmail: "alice@brand.example", displayName: "Alice", contactId: "c1" };
const bob = { id: "mem_bob", loginEmail: "bob@other.example", displayName: "Bob", contactId: "c2" };

describe("Tenant Isolation & RBAC (authz.ts)", () => {
  it("rejects unauthenticated requests with 401", async () => {
    const db = createInMemoryDataClient();
    await expect(resolveTenantContext(null, null, db)).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHENTICATED",
    });
  });

  it("auto-provisions personal org and owner membership idempotently", async () => {
    const db = createInMemoryDataClient();
    const ctx1 = await resolveTenantContext(alice, null, db);
    const ctx2 = await resolveTenantContext(alice, null, db);
    expect(ctx1.orgId).toBe("org_mem_alice");
    expect(ctx1.role).toBe("owner");
    expect(ctx2.orgId).toBe(ctx1.orgId);
    expect(db.dump("BrandzyMemberships")).toHaveLength(1);
    expect(db.dump("BrandzyOrganizations")).toHaveLength(1);
  });

  it("blocks cross-tenant X-Organization-Id spoofing with 403", async () => {
    const db = createInMemoryDataClient();
    const aliceCtx = await resolveTenantContext(alice, null, db);
    await resolveTenantContext(bob, null, db);

    await expect(resolveTenantContext(bob, aliceCtx.orgId, db)).rejects.toMatchObject({
      status: 403,
      code: "CROSS_TENANT_FORBIDDEN",
    });
  });

  it("allows switching to an org where member has active membership", async () => {
    const db = createInMemoryDataClient();
    await resolveTenantContext(alice, null, db);
    await db.insert("BrandzyMemberships", {
      membershipKey: "org_shared:mem_alice",
      orgId: "org_shared",
      memberId: "mem_alice",
      role: "editor",
      status: "active",
    });
    const ctx = await resolveTenantContext(alice, "org_shared", db);
    expect(ctx.orgId).toBe("org_shared");
    expect(ctx.role).toBe("editor");
    expect(() => requireRole(ctx, ["owner", "admin"])).toThrow(AuthzError);
  });

  it("hides cross-tenant records with 404 via assertTenantRecord", async () => {
    const db = createInMemoryDataClient();
    const aliceCtx = await resolveTenantContext(alice, null, db);
    const bobCtx = await resolveTenantContext(bob, null, db);
    const bobCamp = { _id: "camp_1", orgId: bobCtx.orgId, title: "Bob Secret" };

    expect(() => assertTenantRecord(bobCamp, aliceCtx, "Campaign")).toThrow(AuthzError);
    expect(assertTenantRecord(bobCamp, bobCtx, "Campaign")).toEqual(bobCamp);
  });

  it("stores and replays org-scoped idempotency keys without cross-tenant collision", async () => {
    const db = createInMemoryDataClient();
    const miss = await checkIdempotency("org_a", "POST:/api/campaigns", "idem-1", db);
    expect(miss.hit).toBe(false);
    await saveIdempotency("org_a", "POST:/api/campaigns", miss.scopedKey, 201, { id: "c1" }, db);

    const hitA = await checkIdempotency("org_a", "POST:/api/campaigns", "idem-1", db);
    expect(hitA.hit).toBe(true);
    if (hitA.hit) expect(hitA.body).toEqual({ id: "c1" });

    const missB = await checkIdempotency("org_b", "POST:/api/campaigns", "idem-1", db);
    expect(missB.hit).toBe(false);
  });
});
