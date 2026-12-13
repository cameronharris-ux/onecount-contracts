"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FAMILY_HANDOFF_ACTION_TARGETS = exports.FAMILY_HANDOFF_CONFIRMATION_SCHEMA_VERSION = exports.FAMILY_HANDOFF_SCHEMA_VERSION = void 0;
exports.validateFamilyHandoffIntent = validateFamilyHandoffIntent;
exports.buildFamilyHandoffUrl = buildFamilyHandoffUrl;
exports.buildFamilyHandoffWebUrl = buildFamilyHandoffWebUrl;
exports.parseFamilyHandoffUrl = parseFamilyHandoffUrl;
exports.isFamilyHandoffScope = isFamilyHandoffScope;
exports.timestampMs = timestampMs;
exports.getFamilyHandoffProgress = getFamilyHandoffProgress;
exports.getFamilySnapshotFreshness = getFamilySnapshotFreshness;
const deepLinkRegistry_1 = require("./deepLinkRegistry");
exports.FAMILY_HANDOFF_SCHEMA_VERSION = "onecount.family-handoff/v1";
exports.FAMILY_HANDOFF_CONFIRMATION_SCHEMA_VERSION = "onecount.family-handoff-confirmation/v1";
/** Actions always execute in the owning app; Pulse can originate an intent. */
exports.FAMILY_HANDOFF_ACTION_TARGETS = {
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
};
const SCHEMES = {
    onecount: "onecountapp", ops: "onecount", shield: "onecountshield",
    trace: "onecounttrace", pulse: "onecountpulse",
};
const REQUIRED_KEYS = [
    "schemaVersion", "sourceApp", "targetApp", "orgId", "venueId", "sourceRef", "action", "correlationId",
];
const INTENT_KEYS = [...REQUIRED_KEYS, "sourceLineId", "targetRef"];
const MAX_URL_LENGTH = 16384;
const TARGET_ENTITIES = {
    receive: ["delivery", "receiving", "order"],
    reconcile_receiving: ["delivery", "receiving"],
    create_batch: ["batch"], view_batch: ["batch"],
    provide_proof: ["submission", "check", "evidence"],
    check_asset: ["equipment"],
    count_area: ["area"],
    view_task: ["task"], cost_recipe: ["recipe"], view_recipe: ["recipe"],
};
function isRecord(value) {
    if (value === null || typeof value !== "object" || Array.isArray(value))
        return false;
    const prototype = Object.getPrototypeOf(value);
    return (prototype === Object.prototype || prototype === null)
        && Object.getOwnPropertySymbols(value).length === 0
        && Object.values(Object.getOwnPropertyDescriptors(value)).every((d) => "value" in d && d.enumerable);
}
function isOwner(value) {
    return typeof value === "string" && Object.prototype.hasOwnProperty.call(SCHEMES, value);
}
/** IDs only: no whitespace, URL syntax, query fragments, credentials or payloads. */
function isId(value, maxLength = 256) {
    return typeof value === "string" && value.length <= maxLength
        && /^[A-Za-z0-9][A-Za-z0-9._~:-]*$/.test(value);
}
function referenceEntity(value, owner) {
    if (typeof value !== "string" || value.length > 1536)
        return null;
    const match = /^(onecount|ops|playbook|shield|trace|pulse):([a-z][a-z0-9_-]{0,63}):([A-Za-z0-9][A-Za-z0-9._~:%-]*)$/.exec(value);
    if (!match || (match[1] === "playbook" ? "ops" : match[1]) !== owner)
        return null;
    // Encoded delimiters/control characters cannot smuggle a URL into an ID.
    try {
        if (!/^[A-Za-z0-9][A-Za-z0-9._~:-]*$/.test(decodeURIComponent(match[3])))
            return null;
    }
    catch {
        return null;
    }
    return match[2];
}
/** Strict transport validation, not authorization. The receiver must verify access. */
function validateFamilyHandoffIntent(value) {
    if (!isRecord(value) || Object.keys(value).some((key) => !INTENT_KEYS.includes(key))
        || REQUIRED_KEYS.some((key) => !Object.prototype.hasOwnProperty.call(value, key))) {
        return { ok: false, reason: "invalid_shape" };
    }
    if (value.schemaVersion !== exports.FAMILY_HANDOFF_SCHEMA_VERSION)
        return { ok: false, reason: "unsupported_version" };
    if (!isId(value.orgId) || !isId(value.venueId))
        return { ok: false, reason: "invalid_scope" };
    if (!isOwner(value.sourceApp) || !isOwner(value.targetApp)
        || typeof value.action !== "string"
        || !Object.prototype.hasOwnProperty.call(exports.FAMILY_HANDOFF_ACTION_TARGETS, value.action)
        || exports.FAMILY_HANDOFF_ACTION_TARGETS[value.action] !== value.targetApp) {
        return { ok: false, reason: "invalid_action" };
    }
    if (!isId(value.correlationId, 128))
        return { ok: false, reason: "invalid_correlation" };
    if (!referenceEntity(value.sourceRef, value.sourceApp)
        || ("sourceLineId" in value && !isId(value.sourceLineId)))
        return { ok: false, reason: "invalid_reference" };
    if ("targetRef" in value) {
        const entity = referenceEntity(value.targetRef, value.targetApp);
        if (!entity || !TARGET_ENTITIES[value.action].includes(entity)) {
            return { ok: false, reason: "invalid_reference" };
        }
    }
    return { ok: true, intent: Object.freeze({ ...value }) };
}
function encodedQuery(intent) {
    return INTENT_KEYS.filter((key) => key in intent)
        .map((key) => `${key}=${encodeURIComponent(intent[key])}`).join("&");
}
function buildFamilyHandoffUrl(intent) {
    const result = validateFamilyHandoffIntent(intent);
    return result.ok ? `${SCHEMES[result.intent.targetApp]}://family-handoff?${encodedQuery(result.intent)}` : null;
}
/** A fixed first-party route; arbitrary return URLs and origins are never accepted. */
function buildFamilyHandoffWebUrl(intent) {
    const result = validateFamilyHandoffIntent(intent);
    return result.ok ? `${deepLinkRegistry_1.WEB_HUB_BASE}/family-handoff?${encodedQuery(result.intent)}` : null;
}
function parseFamilyHandoffUrl(value) {
    if (typeof value !== "string" || value.length > MAX_URL_LENGTH || value.includes("#"))
        return { ok: false, reason: "invalid_url" };
    const native = /^(onecountapp|onecount|onecountshield|onecounttrace|onecountpulse):\/\/family-handoff\?([^#]+)$/.exec(value);
    const webPrefix = `${deepLinkRegistry_1.WEB_HUB_BASE}/family-handoff?`;
    const query = native?.[2] ?? (value.startsWith(webPrefix) ? value.slice(webPrefix.length) : null);
    if (!query)
        return { ok: false, reason: "invalid_url" };
    const fields = Object.create(null);
    try {
        for (const pair of query.split("&")) {
            const separator = pair.indexOf("=");
            if (separator < 1)
                return { ok: false, reason: "invalid_url" };
            const key = decodeURIComponent(pair.slice(0, separator));
            if (Object.prototype.hasOwnProperty.call(fields, key))
                return { ok: false, reason: "ambiguous_query" };
            fields[key] = decodeURIComponent(pair.slice(separator + 1));
        }
    }
    catch {
        return { ok: false, reason: "invalid_url" };
    }
    const result = validateFamilyHandoffIntent(fields);
    if (result.ok && native && SCHEMES[result.intent.targetApp] !== native[1])
        return { ok: false, reason: "invalid_action" };
    return result;
}
/** The owning app still checks membership and the referenced record's actual scope. */
function isFamilyHandoffScope(intent, scope) {
    const result = validateFamilyHandoffIntent(intent);
    return result.ok && isId(scope?.orgId) && isId(scope?.venueId)
        && result.intent.orgId === scope.orgId && result.intent.venueId === scope.venueId;
}
/** Source RFC3339 timestamps, including PostgreSQL fractions and explicit offsets. */
function timestampMs(value) {
    if (typeof value !== "string")
        return null;
    const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d{1,6})?(Z|[+-](\d{2}):(\d{2}))$/.exec(value);
    if (!match || (match[2] !== "Z" && (Number(match[3]) > 23 || Number(match[4]) > 59)))
        return null;
    // Validate the written wall-clock date before applying the offset. Date.parse
    // otherwise normalizes February 30 or 24:00 into a different calendar day.
    const wallClock = Date.parse(`${match[1]}.000Z`);
    if (!Number.isFinite(wallClock) || new Date(wallClock).toISOString().slice(0, 19) !== match[1])
        return null;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
}
/**
 * Confirmation must come from an authenticated read of the owning record, never
 * from incoming URL parameters or launcher telemetry. This function validates
 * correlation/scope and does not provide cryptographic proof of that read.
 */
function getFamilyHandoffProgress(intent, input) {
    const pending = { launch: input.openedApp === true ? "opened" : "not_opened", status: "pending" };
    const parsed = validateFamilyHandoffIntent(intent);
    const confirmation = input.confirmation;
    if (!parsed.ok || !isRecord(confirmation))
        return pending;
    const allowed = ["schemaVersion", "ownerApp", "orgId", "venueId", "correlationId", "recordRef", "confirmedAt"];
    if (Object.keys(confirmation).length !== allowed.length || Object.keys(confirmation).some((key) => !allowed.includes(key))
        || confirmation.schemaVersion !== exports.FAMILY_HANDOFF_CONFIRMATION_SCHEMA_VERSION
        || confirmation.ownerApp !== intent.targetApp || confirmation.orgId !== intent.orgId
        || confirmation.venueId !== intent.venueId || confirmation.correlationId !== intent.correlationId
        || timestampMs(confirmation.confirmedAt) === null)
        return pending;
    const entity = referenceEntity(confirmation.recordRef, intent.targetApp);
    if (!entity || !TARGET_ENTITIES[intent.action].includes(entity)
        || (intent.targetRef !== undefined && confirmation.recordRef !== intent.targetRef))
        return pending;
    return { ...pending, status: "completed" };
}
/** Callers choose a domain TTL and use the source's timestamp, never fetch time. */
function getFamilySnapshotFreshness(input) {
    if (input.connected === false)
        return { status: "not_connected", ageMs: null };
    if (input.pending === true)
        return { status: "pending", ageMs: null };
    const nowMs = input.nowMs ?? Date.now();
    const occurredAt = timestampMs(input.occurredAt);
    if (input.connected !== true || occurredAt === null || !Number.isFinite(nowMs)
        || !Number.isFinite(input.ttlMs) || input.ttlMs <= 0 || occurredAt > nowMs) {
        return { status: "unavailable", ageMs: null };
    }
    const ageMs = nowMs - occurredAt;
    return { status: ageMs > input.ttlMs ? "stale" : "current", ageMs };
}
