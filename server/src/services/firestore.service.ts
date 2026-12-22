import { getAdminFirestore, isFirebaseAdminConfigured } from '../lib/firebase-admin.js';

export class FirestoreService {
  /**
   * Verifies if Firestore Admin client is initialized and ready for persistent writes.
   */
  public static isAvailable(): boolean {
    return isFirebaseAdminConfigured() && getAdminFirestore() !== null;
  }

  /**
   * Records early access leads submitted from landing page dialogue into Firestore.
   */
  public static async recordEarlyAccessLead(data: {
    id: string;
    businessName: string;
    email: string;
    source?: string;
    ipAddress?: string;
  }): Promise<{ recorded: boolean; id: string }> {
    const firestore = getAdminFirestore();
    if (!firestore) {
      return { recorded: false, id: data.id };
    }

    try {
      await firestore.collection('early_access_leads').doc(data.id).set({
        id: data.id,
        businessName: data.businessName,
        email: data.email.toLowerCase().trim(),
        source: data.source || 'landing_modal',
        ipAddress: data.ipAddress || null,
        createdAt: new Date().toISOString(),
      });
      return { recorded: true, id: data.id };
    } catch (err: any) {
      console.warn('[Brandzy Firestore] Lead persistence error:', err.message);
      return { recorded: false, id: data.id };
    }
  }

  /**
   * Persists canonical business profile and context into tenant-isolated business doc.
   */
  public static async persistBusinessProfile(
    organizationId: string,
    profile: {
      version: number;
      businessName: string;
      industry?: string;
      brandVoice?: string;
      positioning?: string;
      targetAudience?: string;
      budgetConstraints?: string;
      facts?: Array<{ category: string; statement: string; type: string; confidence: number }>;
    }
  ): Promise<boolean> {
    const firestore = getAdminFirestore();
    if (!firestore) return false;

    try {
      const docRef = firestore
        .collection('businesses')
        .doc(organizationId)
        .collection('context')
        .doc(`v${profile.version}`);

      await docRef.set({
        ...profile,
        organizationId,
        updatedAt: new Date().toISOString(),
      });

      // Also update current pointer on root business document
      await firestore.collection('businesses').doc(organizationId).set(
        {
          id: organizationId,
          name: profile.businessName,
          currentVersion: profile.version,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );

      return true;
    } catch (err: any) {
      console.warn('[Brandzy Firestore] Profile persistence error:', err.message);
      return false;
    }
  }

  /**
   * Retrieves canonical business profile context from Firestore.
   */
  public static async getBusinessProfile(
    organizationId: string,
    version?: number
  ): Promise<any | null> {
    const firestore = getAdminFirestore();
    if (!firestore) return null;

    try {
      if (version) {
        const snap = await firestore
          .collection('businesses')
          .doc(organizationId)
          .collection('context')
          .doc(`v${version}`)
          .get();
        return snap.exists ? snap.data() : null;
      }

      // Fetch root business doc to get current version
      const bizSnap = await firestore.collection('businesses').doc(organizationId).get();
      if (!bizSnap.exists) return null;

      const currentVersion = bizSnap.data()?.currentVersion || 1;
      const snap = await firestore
        .collection('businesses')
        .doc(organizationId)
        .collection('context')
        .doc(`v${currentVersion}`)
        .get();

      return snap.exists ? snap.data() : null;
    } catch (err: any) {
      console.warn('[Brandzy Firestore] Profile retrieval error:', err.message);
      return null;
    }
  }

  /**
   * Persists an opportunity detected by the intelligence engine into Firestore.
   */
  public static async persistOpportunity(
    organizationId: string,
    opportunity: {
      id: string;
      category: string;
      title: string;
      description: string;
      priorityScore: number;
      requiresHumanApproval: boolean;
      status: string;
      recommendedAction: any;
    }
  ): Promise<boolean> {
    const firestore = getAdminFirestore();
    if (!firestore) return false;

    try {
      await firestore
        .collection('businesses')
        .doc(organizationId)
        .collection('opportunities')
        .doc(opportunity.id)
        .set({
          ...opportunity,
          organizationId,
          createdAt: new Date().toISOString(),
        });
      return true;
    } catch (err: any) {
      console.warn('[Brandzy Firestore] Opportunity persistence error:', err.message);
      return false;
    }
  }

  /**
   * Retrieves active opportunities for an organization.
   */
  public static async getOpportunities(organizationId: string): Promise<any[]> {
    const firestore = getAdminFirestore();
    if (!firestore) return [];

    try {
      const snap = await firestore
        .collection('businesses')
        .doc(organizationId)
        .collection('opportunities')
        .orderBy('priorityScore', 'desc')
        .limit(20)
        .get();

      return snap.docs.map((doc: any) => doc.data());
    } catch (err: any) {
      console.warn('[Brandzy Firestore] Opportunities retrieval error:', err.message);
      return [];
    }
  }

  /**
   * Best-effort tenant deletion for DPDP erasure. Returns true when the
   * mirror was reachable and tenant docs were removed, false when the
   * operation must be retried (caller enqueues a durable retry job).
   */
  public static async deleteTenantData(
    organizationId: string,
    _userId: string,
    soleMember: boolean
  ): Promise<boolean> {
    const firestore = getAdminFirestore();
    if (!firestore) return true;
    try {
      // Remove the tenant context mirror; per-user docs are keyed under it.
      const ctx = await (firestore as any).collection('businesses').doc(organizationId).collection('context').listDocuments?.();
      if (Array.isArray(ctx)) {
        for (const doc of ctx) {
          try { await doc.delete(); } catch { return false; }
        }
      }
      if (soleMember) {
        try { await (firestore as any).collection('businesses').doc(organizationId).delete(); } catch { return false; }
      }
      try { await (firestore as any).collection('users').doc(_userId).delete(); } catch { /* user doc may not exist */ }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Appends an immutable audit log entry into Firestore.
   */
  public static async appendAuditLog(entry: {
    organizationId: string;
    userId: string;
    action: string;
    entityType: string;
    entityId: string;
    details?: any;
  }): Promise<boolean> {
    const firestore = getAdminFirestore();
    if (!firestore) return false;

    try {
      await firestore
        .collection('businesses')
        .doc(entry.organizationId)
        .collection('audit_logs')
        .add({
          ...entry,
          timestamp: new Date().toISOString(),
        });
      return true;
    } catch (err: any) {
      console.warn('[Brandzy Firestore] Audit log write error:', err.message);
      return false;
    }
  }
}
