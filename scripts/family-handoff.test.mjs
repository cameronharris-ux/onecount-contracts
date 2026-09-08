import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const c = require("../dist/index.js");
const intent = {
  schemaVersion: "onecount.family-handoff/v1",
  sourceApp: "onecount",
  targetApp: "trace",
  orgId: "org-1",
  venueId: "venue-1",
  sourceRef: "onecount:invoice:invoice-1",
  sourceLineId: "line-2",
  action: "create_batch",
  correlationId: "handoff-1",
};
const nowMs = Date.parse("2026-09-08T12:00:00.000Z");
const receipt = {
  schemaVersion: "onecount.family-handoff-confirmation/v1",
  ownerApp: "trace",
  orgId: "org-1",
  venueId: "venue-1",
  correlationId: "handoff-1",
  recordRef: "trace:batch:batch-1",
  confirmedAt: "2026-09-08T11:59:00.000Z",
};

test("new contract API is available without replacing the previous registry", () => {
  assert.equal(typeof c.validateFamilyHandoffIntent, "function");
  assert.equal(typeof c.parseTraceQr, "function");
  assert.equal(c.WEB_HUB_FALLBACKS.onecountplaybook, "https://onecount.ai/dashboard/operations");
});

test("native and controlled web navigation preserve the same scoped intent", () => {
  assert.equal(typeof c.buildFamilyHandoffUrl, "function");
  const url = c.buildFamilyHandoffUrl(intent);
  assert.match(url, /^onecounttrace:\/\/family-handoff\?/);
  assert.deepEqual(c.parseFamilyHandoffUrl(url), { ok: true, intent });
  const web = c.buildFamilyHandoffWebUrl(intent);
  assert.match(web, /^https:\/\/onecount\.ai\/family-handoff\?/);
  assert.deepEqual(c.parseFamilyHandoffUrl(web), { ok: true, intent });
});

test("each supported action routes only to its owning product", () => {
  assert.equal(typeof c.buildFamilyHandoffUrl, "function");
  const fixtures = [
    ["receive", "ops", "onecount"],
    ["reconcile_receiving", "onecount", "onecountapp"],
    ["create_batch", "trace", "onecounttrace"],
    ["view_batch", "trace", "onecounttrace"],
    ["provide_proof", "shield", "onecountshield"],
    ["view_task", "ops", "onecount"],
    ["cost_recipe", "onecount", "onecountapp"],
    ["view_recipe", "ops", "onecount"],
  ];
  for (const [action, targetApp, scheme] of fixtures) {
    const fixture = { ...intent, action, targetApp };
    assert.equal(c.validateFamilyHandoffIntent(fixture).ok, true);
    assert.ok(c.buildFamilyHandoffUrl(fixture).startsWith(`${scheme}://family-handoff?`));
    assert.equal(c.validateFamilyHandoffIntent({ ...fixture, targetApp: "pulse" }).ok, false);
  }
});

test("legacy recipe references belong to Ops; new app identities stay canonical", () => {
  assert.equal(typeof c.validateFamilyHandoffIntent, "function");
  const legacy = { ...intent, sourceApp: "ops", sourceRef: "playbook:recipe:recipe-1" };
  assert.deepEqual(c.validateFamilyHandoffIntent(legacy), { ok: true, intent: legacy });
  assert.equal(c.validateFamilyHandoffIntent({ ...legacy, sourceApp: "playbook" }).ok, false);
  assert.equal(c.validateFamilyHandoffIntent({ ...intent, sourceRef: "ops:recipe:recipe-1" }).ok, false);
});

test("malformed, unknown, credential-bearing and oversized intent fields fail closed", () => {
  assert.equal(typeof c.validateFamilyHandoffIntent, "function");
  for (const override of [
    { schemaVersion: "onecount.family-handoff/v2" },
    { orgId: "" }, { orgId: " org-1" }, { venueId: ["venue-1", "venue-2"] },
    { venueId: "venue-1\nvenue-2" }, { orgId: "org/other" },
    { correlationId: "x".repeat(129) }, { sourceRef: "invoice-1" },
    { targetRef: "shield:submission:proof-1" }, { action: "delete_all" },
    { access_token: "secret" }, { returnUrl: "https://evil.example" },
    { password: "secret" }, { sourceLineId: undefined },
  ]) {
    assert.equal(c.validateFamilyHandoffIntent({ ...intent, ...override }).ok, false);
    assert.equal(c.buildFamilyHandoffUrl({ ...intent, ...override }), null);
  }
  for (const value of [null, [], 7, "intent"]) assert.equal(c.validateFamilyHandoffIntent(value).ok, false);
});

test("native and web parsers reject ambiguous scope and destinations", () => {
  assert.equal(typeof c.parseFamilyHandoffUrl, "function");
  const good = c.buildFamilyHandoffUrl(intent);
  for (const bad of [
    `${good}&orgId=org-2`, `${good}&%6FrgId=org-2`, `${good}&venueId=venue-1`,
    `${good}&access_token=secret`, `${good}#fragment`, `${good}&sourceLineId=%ZZ`,
    good.replace("onecounttrace://", "onecountshield://"),
    good.replace("onecounttrace://", "onecountplaybook://"),
    good.replace("onecounttrace://", "onecounttrace://user:password@"),
    good.replace("family-handoff?", "family-handoff/extra?"),
    good.replace("family-handoff?", "family-handoff?bad&"),
    c.buildFamilyHandoffWebUrl(intent).replace("onecount.ai", "onecount.ai.evil.example"),
    c.buildFamilyHandoffWebUrl(intent).replace("https:", "http:"),
    `${good}&padding=${"x".repeat(4096)}`, "%ZZ", null,
  ]) assert.equal(c.parseFamilyHandoffUrl(bad).ok, false);
});

test("scope verification requires an exact organization and venue match", () => {
  assert.equal(typeof c.isFamilyHandoffScope, "function");
  assert.equal(c.isFamilyHandoffScope(intent, { orgId: "org-1", venueId: "venue-1" }), true);
  assert.equal(c.isFamilyHandoffScope(intent, { orgId: "org-1", venueId: "venue-2" }), false);
  assert.equal(c.isFamilyHandoffScope(intent, { orgId: "org-2", venueId: "venue-1" }), false);
  assert.equal(c.isFamilyHandoffScope({ ...intent, sourceRef: "bad" }, { orgId: "org-1", venueId: "venue-1" }), false);
});

test("opening an app is separate from authenticated owning-record completion", () => {
  assert.equal(typeof c.getFamilyHandoffProgress, "function");
  assert.deepEqual(c.getFamilyHandoffProgress(intent, {}), { launch: "not_opened", status: "pending" });
  assert.deepEqual(c.getFamilyHandoffProgress(intent, { openedApp: true }), { launch: "opened", status: "pending" });
  assert.deepEqual(c.getFamilyHandoffProgress(intent, { openedApp: true, confirmation: receipt }), { launch: "opened", status: "completed" });
  for (const override of [
    { ownerApp: "ops" }, { venueId: "venue-2" }, { orgId: "org-2" },
    { correlationId: "other" }, { recordRef: "ops:task:task-1" },
    { recordRef: "trace:recall:recall-1" }, { confirmedAt: "not-a-date" },
    { confirmedAt: "2026-02-30T12:00:00.000Z" },
    { schemaVersion: "onecount.family-handoff-confirmation/v2" },
    { access_token: "secret" },
  ]) assert.equal(c.getFamilyHandoffProgress(intent, { openedApp: true, confirmation: { ...receipt, ...override } }).status, "pending");
  assert.equal(c.getFamilyHandoffProgress({ ...intent, targetRef: "trace:batch:other" }, { confirmation: receipt }).status, "pending");
});

test("snapshot freshness uses the caller's domain TTL and actual timestamp age", () => {
  assert.equal(typeof c.getFamilySnapshotFreshness, "function");
  const opts = { connected: true, nowMs, ttlMs: 60_000 };
  assert.deepEqual(c.getFamilySnapshotFreshness({ ...opts, occurredAt: "2026-09-08T11:59:30.000Z" }), { status: "current", ageMs: 30_000 });
  assert.deepEqual(c.getFamilySnapshotFreshness({ ...opts, occurredAt: "2026-09-08T11:59:00.000Z" }), { status: "current", ageMs: 60_000 });
  assert.deepEqual(c.getFamilySnapshotFreshness({ ...opts, occurredAt: "2026-09-08T11:58:59.000Z" }), { status: "stale", ageMs: 61_000 });
  assert.equal(c.getFamilySnapshotFreshness({ ...opts, ttlMs: 120_000, occurredAt: "2026-09-08T11:58:59.000Z" }).status, "current");
});

test("missing, future, malformed timestamps and invalid TTLs are unavailable", () => {
  assert.equal(typeof c.getFamilySnapshotFreshness, "function");
  const opts = { connected: true, nowMs, ttlMs: 60_000 };
  for (const occurredAt of [undefined, null, "", "yesterday", "2026-02-30T12:00:00.000Z", "2026-09-08", "2026-09-08T12:00:01.000Z"]) {
    assert.deepEqual(c.getFamilySnapshotFreshness({ ...opts, occurredAt }), { status: "unavailable", ageMs: null });
  }
  for (const ttlMs of [undefined, -1, 0, NaN, Infinity]) {
    assert.equal(c.getFamilySnapshotFreshness({ ...opts, ttlMs, occurredAt: "2026-09-08T12:00:00.000Z" }).status, "unavailable");
  }
  assert.deepEqual(c.getFamilySnapshotFreshness({ ...opts, connected: false }), { status: "not_connected", ageMs: null });
  assert.deepEqual(c.getFamilySnapshotFreshness({ ...opts, pending: true }), { status: "pending", ageMs: null });
});

test("source timestamps retain equivalent offsets and PostgreSQL microsecond precision", () => {
  const opts = { connected: true, nowMs, ttlMs: 60_000 };
  for (const occurredAt of ["2026-09-08T21:59:30+10:00", "2026-09-08T11:59:30.000000+00:00", "2026-09-08T11:59:30Z"]) {
    assert.deepEqual(c.getFamilySnapshotFreshness({ ...opts, occurredAt }), { status: "current", ageMs: 30_000 });
  }
  for (const occurredAt of ["2026-02-30T12:00:00+10:00", "2026-09-08T11:59:30+00:99", "2026-09-08T24:00:00Z"]) {
    assert.equal(c.getFamilySnapshotFreshness({ ...opts, occurredAt }).status, "unavailable");
  }
});

test("existing Ops committed receiving refs and colon-scoped identities survive navigation", () => {
  // Mirrors buildCommittedReceivingSourceRef in Ops lib/ops/receivingIdentity.ts.
  // The long form remains within Ops's 1024-byte source key / 1536-char ref bounds.
  const sourceKey = JSON.stringify(["onecount.ops/receiving/v2", "order", `account:${"a".repeat(120)}`, `org:${"o".repeat(120)}`, `venue:${"v".repeat(120)}`, `order:${"r".repeat(120)}`]);
  const sourceRef = `ops:receiving:v2:${Buffer.from(sourceKey).toString("base64url")}:01234567:89abcdef`;
  assert.ok(sourceRef.length > 640 && sourceRef.length <= 1536);
  const fixture = { ...intent, sourceApp: "ops", targetApp: "onecount", action: "reconcile_receiving", sourceRef,
    sourceLineId: "order-line:line_a", orgId: "org:venue-group", venueId: "venue:central-kitchen" };
  assert.deepEqual(c.validateFamilyHandoffIntent(fixture), { ok: true, intent: fixture });
  assert.deepEqual(c.parseFamilyHandoffUrl(c.buildFamilyHandoffUrl(fixture)), { ok: true, intent: fixture });
  assert.equal(c.validateFamilyHandoffIntent({ ...fixture, sourceRef: `ops:receiving:${"a".repeat(1536)}` }).ok, false);
  assert.equal(c.validateFamilyHandoffIntent({ ...fixture, sourceLineId: "a".repeat(257) }).ok, false);
});

test("existing Trace line seeds, deterministic batch ids and family-demo recipe refs round-trip", () => {
  const sourceRef = "onecount:receiving:rc_1:line:0";
  const targetRef = `trace:batch:bat_rcv_${encodeURIComponent(`org_1:venue_1:${sourceRef}`)}`;
  const fixture = { ...intent, orgId: "org_1", venueId: "venue_1", sourceRef, targetRef, sourceLineId: "onecount:receiving:rc_1:line:0" };
  assert.deepEqual(c.parseFamilyHandoffUrl(c.buildFamilyHandoffUrl(fixture)), { ok: true, intent: fixture });
  const demo = { ...intent, sourceApp: "ops", sourceRef: "playbook:recipe:family-demo:recipe:roast-chicken",
    orgId: "d0000000-0000-4000-a000-000000000001", venueId: "d0000000-0000-4000-b000-000000000002",
    sourceLineId: "fd_ops_supplier_item_000000000002_001" };
  assert.deepEqual(c.parseFamilyHandoffUrl(c.buildFamilyHandoffWebUrl(demo)), { ok: true, intent: demo });
});

test('Pulse equipment and area intents preserve exact scope and owner references', () => {
  for (const [action, targetApp, entity] of [['check_asset', 'shield', 'equipment'], ['count_area', 'onecount', 'area']]) {
    const value = { ...intent, sourceApp: 'pulse', sourceRef: 'pulse:tag:tag-1', action, targetApp, targetRef: `${targetApp}:${entity}:record-1` };
    assert.deepEqual(c.validateFamilyHandoffIntent(value), { ok: true, intent: value });
    assert.deepEqual(c.parseFamilyHandoffUrl(c.buildFamilyHandoffUrl(value)), { ok: true, intent: value });
    assert.deepEqual(c.parseFamilyHandoffUrl(c.buildFamilyHandoffWebUrl(value)), { ok: true, intent: value });
    assert.equal(c.validateFamilyHandoffIntent({ ...value, targetRef: `${targetApp}:recipe:record-1` }).ok, false);
    assert.equal(c.getFamilyHandoffProgress(value, { openedApp: true }).status, 'pending');
  }
});
