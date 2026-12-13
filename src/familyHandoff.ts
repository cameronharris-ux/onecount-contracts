import { WEB_HUB_BASE } from "./deepLinkRegistry";
import type { OwnerApp } from "./productIdentity";

export const FAMILY_HANDOFF_SCHEMA_VERSION = "onecount.family-handoff/v1" as const;
export const FAMILY_HANDOFF_CONFIRMATION_SCHEMA_VERSION = "onecount.family-handoff-confirmation/v1" as const;

/** Actions always execute in the owning app; Pulse can originate an intent. */
export const FAMILY_HANDOFF_ACTION_TARGETS = {
  receive: "ops",
  reconcile_receiving: "onecount",
  create_batch: "trace",
  view_batch: "trace",
  provide_proof: "shield",
  check_asset: "shield",
  count_area: "onecount",
  view_task: "ops",
  cost_recipe: "onecount",
  view_recipe: "ops",
} as const satisfies Record<string, OwnerApp>;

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

export type FamilyHandoffInvalidReason =
  | "invalid_shape" | "unsupported_version" | "invalid_scope" | "invalid_reference"
  | "invalid_action" | "invalid_correlation" | "invalid_url" | "ambiguous_query";
export type FamilyHandoffParseResult =
  | { ok: true; intent: FamilyHandoffIntentV1 }
  | { ok: false; reason: FamilyHandoffInvalidReason };

const SCHEMES: Readonly<Record<OwnerApp, string>> = {
  onecount: "onecountapp", ops: "onecount", shield: "onecountshield",
  trace: "onecounttrace", pulse: "onecountpulse",
};
const REQUIRED_KEYS = [
  "schemaVersion", "sourceApp", "targetApp", "orgId", "venueId", "sourceRef", "action", "correlationId",
] as const;
const INTENT_KEYS = [...REQUIRED_KEYS, "sourceLineId", "targetRef"] as const;
const MAX_URL_LENGTH = 16_384;
const TARGET_ENTITIES: Readonly<Record<FamilyHandoffAction, readonly string[]>> = {
  receive: ["delivery", "receiving", "order"],
  reconcile_receiving: ["delivery", "receiving"],
  create_batch: ["batch"], view_batch: ["batch"],
  provide_proof: ["submission", "check", "evidence"],
  check_asset: ["equipment"],
  count_area: ["area"],
  view_task: ["task"], cost_recipe: ["recipe"], view_recipe: ["recipe"],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null)
    && Object.getOwnPropertySymbols(value).length === 0
    && Object.values(Object.getOwnPropertyDescriptors(value)).every((d) => "value" in d && d.enumerable);
}

function isOwner(value: unknown): value is OwnerApp {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(SCHEMES, value);
}

/** IDs only: no whitespace, URL syntax, query fragments, credentials or payloads. */
function isId(value: unknown, maxLength = 256): value is string {
  return typeof value === "string" && value.length <= maxLength
    && /^[A-Za-z0-9][A-Za-z0-9._~:-]*$/.test(value);
}

function referenceEntity(value: unknown, owner: OwnerApp): string | null {
  if (typeof value !== "string" || value.length > 1536) return null;
  const match = /^(onecount|ops|playbook|shield|trace|pulse):([a-z][a-z0-9_-]{0,63}):([A-Za-z0-9][A-Za-z0-9._~:%-]*)$/.exec(value);
  if (!match || (match[1] === "playbook" ? "ops" : match[1]) !== owner) return null;
  // Encoded delimiters/control characters cannot smuggle a URL into an ID.
  try {
    if (!/^[A-Za-z0-9][A-Za-z0-9._~:-]*$/.test(decodeURIComponent(match[3]))) return null;
  } catch { return null; }
  return match[2];
}

/** Strict transport validation, not authorization. The receiver must verify access. */
export function validateFamilyHandoffIntent(value: unknown): FamilyHandoffParseResult {
  if (!isRecord(value) || Object.keys(value).some((key) => !(INTENT_KEYS as readonly string[]).includes(key))
    || REQUIRED_KEYS.some((key) => !Object.prototype.hasOwnProperty.call(value, key))) {
    return { ok: false, reason: "invalid_shape" };
  }
  if (value.schemaVersion !== FAMILY_HANDOFF_SCHEMA_VERSION) return { ok: false, reason: "unsupported_version" };
  if (!isId(value.orgId) || !isId(value.venueId)) return { ok: false, reason: "invalid_scope" };
  if (!isOwner(value.sourceApp) || !isOwner(value.targetApp)
    || typeof value.action !== "string"
    || !Object.prototype.hasOwnProperty.call(FAMILY_HANDOFF_ACTION_TARGETS, value.action)
    || FAMILY_HANDOFF_ACTION_TARGETS[value.action as FamilyHandoffAction] !== value.targetApp) {
    return { ok: false, reason: "invalid_action" };
  }
  if (!isId(value.correlationId, 128)) return { ok: false, reason: "invalid_correlation" };
  if (!referenceEntity(value.sourceRef, value.sourceApp)
    || ("sourceLineId" in value && !isId(value.sourceLineId))) return { ok: false, reason: "invalid_reference" };
  if ("targetRef" in value) {
    const entity = referenceEntity(value.targetRef, value.targetApp);
    if (!entity || !TARGET_ENTITIES[value.action as FamilyHandoffAction].includes(entity)) {
      return { ok: false, reason: "invalid_reference" };
    }
  }
  return { ok: true, intent: Object.freeze({ ...value }) as unknown as FamilyHandoffIntentV1 };
}

function encodedQuery(intent: FamilyHandoffIntentV1): string {
  return INTENT_KEYS.filter((key) => key in intent)
    .map((key) => `${key}=${encodeURIComponent(intent[key] as string)}`).join("&");
}

export function buildFamilyHandoffUrl(intent: FamilyHandoffIntentV1): string | null {
  const result = validateFamilyHandoffIntent(intent);
  return result.ok ? `${SCHEMES[result.intent.targetApp]}://family-handoff?${encodedQuery(result.intent)}` : null;
}

/** A fixed first-party route; arbitrary return URLs and origins are never accepted. */
export function buildFamilyHandoffWebUrl(intent: FamilyHandoffIntentV1): string | null {
  const result = validateFamilyHandoffIntent(intent);
  return result.ok ? `${WEB_HUB_BASE}/family-handoff?${encodedQuery(result.intent)}` : null;
}

export function parseFamilyHandoffUrl(value: unknown): FamilyHandoffParseResult {
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH || value.includes("#")) return { ok: false, reason: "invalid_url" };
  const native = /^(onecountapp|onecount|onecountshield|onecounttrace|onecountpulse):\/\/family-handoff\?([^#]+)$/.exec(value);
  const webPrefix = `${WEB_HUB_BASE}/family-handoff?`;
  const query = native?.[2] ?? (value.startsWith(webPrefix) ? value.slice(webPrefix.length) : null);
  if (!query) return { ok: false, reason: "invalid_url" };
  const fields: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  try {
    for (const pair of query.split("&")) {
      const separator = pair.indexOf("=");
      if (separator < 1) return { ok: false, reason: "invalid_url" };
      const key = decodeURIComponent(pair.slice(0, separator));
      if (Object.prototype.hasOwnProperty.call(fields, key)) return { ok: false, reason: "ambiguous_query" };
      fields[key] = decodeURIComponent(pair.slice(separator + 1));
    }
  } catch { return { ok: false, reason: "invalid_url" }; }
  const result = validateFamilyHandoffIntent(fields);
  if (result.ok && native && SCHEMES[result.intent.targetApp] !== native[1]) return { ok: false, reason: "invalid_action" };
  return result;
}

/** The owning app still checks membership and the referenced record's actual scope. */
export function isFamilyHandoffScope(intent: FamilyHandoffIntentV1, scope: { orgId: string; venueId: string }): boolean {
  const result = validateFamilyHandoffIntent(intent);
  return result.ok && isId(scope?.orgId) && isId(scope?.venueId)
    && result.intent.orgId === scope.orgId && result.intent.venueId === scope.venueId;
}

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
export function timestampMs(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d{1,6})?(Z|[+-](\d{2}):(\d{2}))$/.exec(value);
  if (!match || (match[2] !== "Z" && (Number(match[3]) > 23 || Number(match[4]) > 59))) return null;
  // Validate the written wall-clock date before applying the offset. Date.parse
  // otherwise normalizes February 30 or 24:00 into a different calendar day.
  const wallClock = Date.parse(`${match[1]}.000Z`);
  if (!Number.isFinite(wallClock) || new Date(wallClock).toISOString().slice(0, 19) !== match[1]) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Confirmation must come from an authenticated read of the owning record, never
 * from incoming URL parameters or launcher telemetry. This function validates
 * correlation/scope and does not provide cryptographic proof of that read.
 */
export function getFamilyHandoffProgress(
  intent: FamilyHandoffIntentV1,
  input: { openedApp?: boolean; confirmation?: unknown },
): FamilyHandoffProgress {
  const pending: FamilyHandoffProgress = { launch: input.openedApp === true ? "opened" : "not_opened", status: "pending" };
  const parsed = validateFamilyHandoffIntent(intent);
  const confirmation = input.confirmation;
  if (!parsed.ok || !isRecord(confirmation)) return pending;
  const allowed = ["schemaVersion", "ownerApp", "orgId", "venueId", "correlationId", "recordRef", "confirmedAt"];
  if (Object.keys(confirmation).length !== allowed.length || Object.keys(confirmation).some((key) => !allowed.includes(key))
    || confirmation.schemaVersion !== FAMILY_HANDOFF_CONFIRMATION_SCHEMA_VERSION
    || confirmation.ownerApp !== intent.targetApp || confirmation.orgId !== intent.orgId
    || confirmation.venueId !== intent.venueId || confirmation.correlationId !== intent.correlationId
    || timestampMs(confirmation.confirmedAt) === null) return pending;
  const entity = referenceEntity(confirmation.recordRef, intent.targetApp);
  if (!entity || !TARGET_ENTITIES[intent.action].includes(entity)
    || (intent.targetRef !== undefined && confirmation.recordRef !== intent.targetRef)) return pending;
  return { ...pending, status: "completed" };
}

export type FamilySnapshotFreshnessStatus = "current" | "stale" | "unavailable" | "not_connected" | "pending";
export interface FamilySnapshotFreshness {
  status: FamilySnapshotFreshnessStatus;
  ageMs: number | null;
}

/** Callers choose a domain TTL and use the source's timestamp, never fetch time. */
export function getFamilySnapshotFreshness(input: {
  connected: boolean;
  pending?: boolean;
  occurredAt?: string | null;
  ttlMs: number;
  nowMs?: number;
}): FamilySnapshotFreshness {
  if (input.connected === false) return { status: "not_connected", ageMs: null };
  if (input.pending === true) return { status: "pending", ageMs: null };
  const nowMs = input.nowMs ?? Date.now();
  const occurredAt = timestampMs(input.occurredAt);
  if (input.connected !== true || occurredAt === null || !Number.isFinite(nowMs)
    || !Number.isFinite(input.ttlMs) || input.ttlMs <= 0 || occurredAt > nowMs) {
    return { status: "unavailable", ageMs: null };
  }
  const ageMs = nowMs - occurredAt;
  return { status: ageMs > input.ttlMs ? "stale" : "current", ageMs };
}
