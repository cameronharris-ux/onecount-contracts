import type { OwnerApp } from "./productIdentity";
export declare const FAMILY_HANDOFF_SCHEMA_VERSION: "onecount.family-handoff/v1";
export declare const FAMILY_HANDOFF_CONFIRMATION_SCHEMA_VERSION: "onecount.family-handoff-confirmation/v1";
/** Actions always execute in the owning app; Pulse can originate an intent. */
export declare const FAMILY_HANDOFF_ACTION_TARGETS: {
    readonly receive: "ops";
    readonly reconcile_receiving: "onecount";
    readonly create_batch: "trace";
    readonly view_batch: "trace";
    readonly provide_proof: "shield";
    readonly check_asset: "shield";
    readonly count_area: "onecount";
    readonly view_task: "ops";
    readonly cost_recipe: "onecount";
    readonly view_recipe: "ops";
};
export type FamilyHandoffAction = keyof typeof FAMILY_HANDOFF_ACTION_TARGETS;
export interface FamilyHandoffIntentV1 {
    readonly schemaVersion: typeof FAMILY_HANDOFF_SCHEMA_VERSION;
    readonly sourceApp: OwnerApp;
    readonly targetApp: OwnerApp;
    readonly orgId: string;
    readonly venueId: string;
    readonly sourceRef: string;
    readonly sourceLineId?: string;
    readonly targetRef?: string;
    readonly action: FamilyHandoffAction;
    readonly correlationId: string;
}
export type FamilyHandoffInvalidReason = "invalid_shape" | "unsupported_version" | "invalid_scope" | "invalid_reference" | "invalid_action" | "invalid_correlation" | "invalid_url" | "ambiguous_query";
export type FamilyHandoffParseResult = {
    ok: true;
    intent: FamilyHandoffIntentV1;
} | {
    ok: false;
    reason: FamilyHandoffInvalidReason;
};
/** Strict transport validation, not authorization. The receiver must verify access. */
export declare function validateFamilyHandoffIntent(value: unknown): FamilyHandoffParseResult;
export declare function buildFamilyHandoffUrl(intent: FamilyHandoffIntentV1): string | null;
/** A fixed first-party route; arbitrary return URLs and origins are never accepted. */
export declare function buildFamilyHandoffWebUrl(intent: FamilyHandoffIntentV1): string | null;
export declare function parseFamilyHandoffUrl(value: unknown): FamilyHandoffParseResult;
/** The owning app still checks membership and the referenced record's actual scope. */
export declare function isFamilyHandoffScope(intent: FamilyHandoffIntentV1, scope: {
    orgId: string;
    venueId: string;
}): boolean;
export interface FamilyHandoffConfirmationV1 {
    readonly schemaVersion: typeof FAMILY_HANDOFF_CONFIRMATION_SCHEMA_VERSION;
    readonly ownerApp: OwnerApp;
    readonly orgId: string;
    readonly venueId: string;
    readonly correlationId: string;
    readonly recordRef: string;
    readonly confirmedAt: string;
}
export interface FamilyHandoffProgress {
    launch: "not_opened" | "opened";
    status: "pending" | "completed";
}
/** Source RFC3339 timestamps, including PostgreSQL fractions and explicit offsets. */
export declare function timestampMs(value: unknown): number | null;
/**
 * Confirmation must come from an authenticated read of the owning record, never
 * from incoming URL parameters or launcher telemetry. This function validates
 * correlation/scope and does not provide cryptographic proof of that read.
 */
export declare function getFamilyHandoffProgress(intent: FamilyHandoffIntentV1, input: {
    openedApp?: boolean;
    confirmation?: unknown;
}): FamilyHandoffProgress;
export type FamilySnapshotFreshnessStatus = "current" | "stale" | "unavailable" | "not_connected" | "pending";
export interface FamilySnapshotFreshness {
    status: FamilySnapshotFreshnessStatus;
    ageMs: number | null;
}
/** Callers choose a domain TTL and use the source's timestamp, never fetch time. */
export declare function getFamilySnapshotFreshness(input: {
    connected: boolean;
    pending?: boolean;
    occurredAt?: string | null;
    ttlMs: number;
    nowMs?: number;
}): FamilySnapshotFreshness;
