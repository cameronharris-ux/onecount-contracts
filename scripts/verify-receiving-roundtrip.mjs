// Local sibling check, outside published dist. Node 22.15+ with --experimental-transform-types.
// Exercise the real projections, with no native session, network, database or printer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { registerHooks } from "node:module";
import { pendingReceiving, groupedReceiving, toCatalogItemFacts } from "../dist/index.js";

const apps = ["OneCount-Playbook", "One-Count/one-count-app", "OneCount-Shield", "OneCount-Trace"]
  .map(name => new URL(`../../${name}/lib/`, import.meta.url).href);
const [ops, core, shield, trace] = apps;
// Test doubles cover only login, clients, link destination and the unused new-item branch.
// Selected catalog IDs and the invoice authorisation are synthetic inputs.
const offline = `data:text/javascript,${encodeURIComponent(`
  export const supabase = null, ONECOUNT_FAMILY_TARGETS = { traceLabels: "offline" };
  export function unexpected() { throw Error("Unexpected dependency in offline fixture"); }
  export {unexpected as dynamicFrom, unexpected as getSession, unexpected as makeStableId,
    unexpected as getCanonicalSupplier};
`)}`;
// Resolve each app's @/lib from the *importing* file. Never import its native clients.
const hooks = registerHooks({
  resolve(name, context, next) {
    const root = apps.find(url => context.parentURL?.startsWith(url));
    if (!root || !(name.startsWith("@/lib/") || name.startsWith("."))) return next(name, context);
    const path = new URL(name.replace(/^@\/lib\//, root), context.parentURL).href;
    if (["auth", "supabase", "supabase/client", "onecount/ecosystemLinks"].some(id => path === root + id)
        || path === core + "catalog") return { url: offline, shortCircuit: true };
    return next(path + (path === shield + "ai/regCorpus" ? "/index.ts" : ".ts"), context);
  },
});
const lib = (root, path) => import(root + path + ".ts");
const ids = await lib(ops, "ops/receivingIdentity");
const dock = await lib(ops, "onecount/receivingHandoff");
const { deliverReceivingToOwner } = await lib(ops, "onecount/receivingOwnerDelivery");
const { buildOpsReceivingPlan, reconcileOpsReceivingPlan } = await lib(core, "opsReceivingReconciliation");
const { buildOpsReceivingContext } = await lib(core, "opsReceivingContext");
const { compareReceivingBill } = await lib(core, "receivingMatch");
const invoices = await lib(core, "shieldReceivingContext");
const status = await lib(core, "traceReceivingStatus");
const checks = await lib(shield, "onecount/receivingInbound");
const { buildAllergenDriftCascade } = await lib(shield, "domain/allergenDriftCascade");
const inbound = await lib(trace, "onecount/receivingInbound");
const { selectTraceReceivingSeed } = await lib(trace, "onecount/traceHandoff");
const { resolveReceivingLotCode, receiptPortions } = await lib(trace, "domain/receivingLot");
const { resolveReceivingDeadlineForSave } = await lib(trace, "ai/extraction");
const { buildLabelValues } = await lib(trace, "domain/labelPayload");
const { reviewedDishClaim, dishReviewKey } = await lib(shield, "domain/allergenVerificationCheck");
const { buildCheckEvidenceAuditBundle } = await lib(shield, "domain/checkEvidenceAuditBundle");
const { dishReviewNotices, serviceDietaryPresentation, dietaryPresentation } = await lib(ops, "onecount/ingredientLink");
hooks.deregister();

const scope = { userId: "user-a", orgId: "org-a", venueId: "venue-a" };
const time = "2026-10-06T06:00:00.000Z";
const now = Date.parse(time);
const item = { id: "item-a", orgId: scope.orgId, name: "Dairy sauce", unitOfMeasure: "kg" };
const supplierName = "Supplier A";
const invoiceRef = "INV-42";

function receipt(venueId = scope.venueId, exact = false, replacement, rejectedQty) {
  const source = { accountKey: "account-a", orgId: scope.orgId, venueId, orderId: "po-a",
    operationId: "receive-a", supplierId: "vendor-a", kind: "order", schema: "onecount.ops/receiving/v2" };
  const parent = ids.buildOrderReceivingIdentity(source);
  const receivingSource = { ...source, ...parent };
  const marker = { ...receivingSource, schema: "onecount.ops/receiving-outbox/v2",
    sourceRef: ids.buildReceivingSourceRef(parent), deliveryId: parent.id, createdAt: time, updatedAt: time };
  const lines = (exact ? [["first", 5, 5, "ok"], ["second", 2, 2, "ok"]] :
    [["broken", 1, 1, "damaged"], ["first", 5, 4, "short"], ["second", 2, 2, "ok"], ["missing", 3, 0, "short"]])
    .map(([orderLineId, orderedQty, receivedQty, flag]) => {
      const identity = ids.buildReceivingLineIdentity({ parentSourceKey: parent.sourceKey, sourceLineId: orderLineId });
      return { id: identity.id, deliveryId: parent.id, orderLineId,
        catalogItemId: orderLineId === "first" && replacement?.packs?.originalId ? undefined : item.id,
        itemName: item.name,
        ...(orderLineId === "first" && rejectedQty !== undefined ? { rejectedQty } : {}),
        ...(orderLineId === "first" && replacement ? { replacement } : {}),
        receivedQty, orderedQty, shortDelivered: receivedQty < orderedQty, unit: "kg", flag,
        receivingSource: { ...receivingSource, ...identity } };
    });
  const payload = dock.buildReceivingHandoffPayloadV2({ id: parent.id, supplierName, invoiceRef,
    orderId: source.orderId, venueId, supplierId: source.supplierId, receivingSource, confirmedAt: time,
    status: "confirmed", lineCount: lines.length, shortCount: exact ? 0 : 2, receivedValue: 0 }, lines, marker);
  // Equivalent to the publisher's version switch. Transport itself is outside this check.
  return { payload, row: { ...dock.buildFutureOpsReceivedDeliveryInsert(payload, "vendor-a"), status: "pending_v2" } };
}

async function receive(exact = false, replacement, rejectedQty) {
  const { row } = receipt(scope.venueId, exact, replacement, rejectedQty);
  const plan = buildOpsReceivingPlan(row, scope, replacement ? [item, replacement] : [item]);
  assert.equal(plan.ok, true);
  const ledger = new Map();
  const deps = {
    isCurrent: async () => true, now: () => time,
    readMovement: async m => ledger.get(m.idempotencyKey) ?? { state: "absent" },
    apply: async m => {
      assert.ok(!ledger.has(m.idempotencyKey), "replayed movement");
      const movementId = "mov-" + m.metadata.sourceLineId;
      ledger.set(m.idempotencyKey, { state: "confirmed", movementId });
      return { movementId, error: null };
    },
  };
  const result = await reconcileOpsReceivingPlan(plan, deps);
  assert.deepEqual(await reconcileOpsReceivingPlan(plan, deps), result);
  assert.equal(ledger.size, replacement?.packs?.original ? 3 : 2);
  const context = buildOpsReceivingContext(row, scope, result.lines);
  assert.ok(context);
  return { row, result, context };
}

test("same order in a second venue has a distinct identity and cannot post here", () => {
  const other = receipt("venue-b").row;
  assert.notEqual(receipt().row.id, other.id);
  assert.deepEqual(buildOpsReceivingPlan(other, scope, [item]), { ok: false, reason: "scope_mismatch" });
  assert.equal(buildOpsReceivingPlan({ ...other, venue_id: "venue-a", status: "pending" }, scope, [item]).reason,
    "unsupported_version");
});

test("Ops → stock owner → Ops preserves partials, exclusions and exact acknowledgement on replay", async () => {
  const { row, result, context } = await receive();
  assert.deepEqual(result.lines.map(x => x.state), ["excluded", "applied", "applied", "excluded"]);
  assert.deepEqual(context.line_items.map(x => [x.sourceLineId, x.quantityLabel]), [["first", "4 kg"], ["second", "2 kg"]]);
  const owner = { ...row, status: result.status, applied_at: time, applied_count: result.appliedCount,
    line_items: row.line_items.map((line, i) => ({ ...line, oneCountResult: result.lines[i] })) };
  const observe = data => deliverReceivingToOwner(row, { isCurrent: () => true,
    read: async () => ({ data, error: null }), insert: assert.fail });
  assert.deepEqual(await observe(owner), { status: "applied", appliedCount: 2, confirmedAt: time });
  assert.equal((await observe({ ...owner, line_items: owner.line_items.toReversed() })).status, "conflict");
});

test("a replacement on a short line survives retry, Shield and split Trace intake", async () => {
  const actual = { ...item, id: "item-b", name: "Different sauce" };
  const { row, context } = await receive(false, actual);
  assert.equal(context.line_items[0].name, actual.name);
  assert.equal(context.line_items[1].catalogItemId, item.id);
  const check = checks.buildDeliverySeedFromReceiving(checks.mapReceivingContextRow(context));
  assert.equal(checks.receivingCatalogRef(check.lineItems.find(line => line.sourceLineId === "first")), "onecount:catalog:item-b");
  const intent = status.traceReceivingHandoff("onecount", scope, row.id, "first");
  const selection = selectTraceReceivingSeed(intent, [inbound.mapReceivingContextRow(context)], now);
  assert.equal(selection.kind, "ready");
  assert.equal(selection.seed.catalogItemId, actual.id);
  assert.equal(selection.seed.quantityLabel, "4 kg");
  const parts = receiptPortions(selection.seed.quantityLabel, "X1", [{code:"Y2",amount:"1.75"}]);
  assert.deepEqual(parts.map(p => p.quantity), [2.25,1.75]);
  assert.throws(() => receipt(scope.venueId, false, { ...actual, orgId:"other" }));
  const unresolved = buildOpsReceivingPlan(row, scope, [item, {...actual,id:"same-name"}]);
  assert.equal(unresolved.lines[1].reason, "catalog_match_required");
});

test("mixed packs post once per physical product and retain the correct downstream identities", async () => {
  const actual = { ...item, id: "sub", name: "New sauce", packs: { count: 3, perPack: 0.75, original: 1.75 } };
  const { context, row } = await receive(false, actual);
  const unlinked = await receive(false, { ...actual, packs: { ...actual.packs, originalId: item.id } });
  assert.deepEqual(unlinked.context.line_items, context.line_items);
  assert.throws(() => receipt(scope.venueId, false, { ...actual, packs: { ...actual.packs, originalId: actual.id } }));
  const check = checks.buildDeliverySeedFromReceiving(checks.mapReceivingContextRow(context));
  for (const [lineId, product, qty] of [["first", item.id, 1.75], ["first~replacement", actual.id, 2.25]]) {
    assert.equal(checks.receivingCatalogRef(check.lineItems.find(line => line.sourceLineId === lineId)), "onecount:catalog:" + product);
    const intent = status.traceReceivingHandoff("onecount", scope, row.id, lineId);
    const selection = selectTraceReceivingSeed(intent, [inbound.mapReceivingContextRow(context)], now);
    assert.equal(selection.kind, "ready");
    assert.equal(selection.seed.catalogItemId, product);
    assert.equal(selection.seed.quantityLabel, qty + " kg");
  }
  assert.throws(() => receipt(scope.venueId, false, {...actual, packs: {...actual.packs, count: 4}}));
});

function invoice() {
  const entry = Object.freeze({ pageId: "page-a", lineId: "bill-line-a", selectedCatalogItemId: item.id,
    item: Object.freeze({ description: item.name, productCode: "SKU-42", category: "dairy", quantity: 7,
      unit: "kg", price: 12, lineTotal: 84 }) });
  const plan = Object.freeze({ ...scope, documentId: "invoice-a", documentFingerprint: "revision-a",
    entries: Object.freeze([entry]) });
  const trusted = value => ({ value, confidence: 1, validationFlags: [] });
  const document = { id: plan.documentId, fingerprint: plan.documentFingerprint,
    identity: { supplierName: trusted(supplierName), invoiceNumber: trusted(invoiceRef) } };
  const contentHash = "a".repeat(64);
  const retainedPages = [{ pageId: entry.pageId, pageNumber: 1, contentHash, mimeType: "image/jpeg",
    retainedUri: `file:///app-documents/onecount-shield-receiving/handoff_${document.id}/page-1-${contentHash}.jpg` }];
  const outbound = invoices.buildShieldReceivingHandoffV2({ plan, document, retainedPages,
    supplierId: "vendor-a", createdAt: time });
  return { entry, row: invoices.buildShieldReceivingContextRowV2(outbound) };
}

test("one dock capture supplies Shield and exact Trace seeds, including two identical products", async () => {
  const { row, context } = await receive();
  const check = checks.buildDeliverySeedFromReceiving(checks.mapReceivingContextRow(context));
  const traceContext = inbound.mapReceivingContextRow(context);
  assert.equal(check.supplierName, supplierName);
  assert.equal(check.receivedAt, time);
  assert.equal(check.lineItems.length, 2);
  for (const [index, source] of context.line_items.entries()) {
    const line = check.lineItems.find(x => x.sourceLineId === source.sourceLineId);
    assert.equal(checks.receivingCatalogRef(line), "onecount:catalog:" + item.id);
    const intent = status.traceReceivingHandoff("onecount", scope, row.id, source.sourceLineId);
    assert.ok(intent);
    const selection = selectTraceReceivingSeed(intent, [traceContext], now);
    assert.equal(selection.kind, "ready");
    const { seed } = selection;
    assert.equal(seed.sourceLineId, source.sourceLineId);
    assert.equal(seed.quantityLabel, source.quantityLabel);
    assert.equal(seed.lineIndex, index);
    assert.equal(seed.storageClass, "unknown");
    assert.equal(seed.catalogItemId, item.id);
    assert.equal(status.traceReceivingBatchId(scope, seed.sourceRef),
      inbound.receivingBatchId(scope.orgId, scope.venueId, seed.sourceRef));
    for (const [contexts, clock, reason] of [
      [[{ ...traceContext, venueId: "venue-b" }], now, "missing"],
      [[traceContext, traceContext], now, "ambiguous"],
      [[traceContext], now + 5 * 3600000, "stale"],
    ]) assert.deepEqual(selectTraceReceivingSeed(intent, contexts, clock), { kind: "blocked", reason });
  }
});

test("retain the supplier reference once and flag damage even if the bill equals delivery", async () => {
  const { payload, row } = receipt();
  const { entry, row: bill } = invoice();
  const { context } = await receive();
  assert.equal(payload.supplierDocumentRef, bill.invoice_ref);
  assert.equal(payload.supplierId, bill.supplier_id);
  assert.equal(row.line_items[0].supplierDocumentRef, invoiceRef);
  assert.ok(row.line_items.slice(1).every(line => !line.supplierDocumentRef));
  const mismatch = compare(await receive());
  assert.match(mismatch.summary[0], /Ordered 11 .*Delivered 7 .*Accepted 6 .*Billed 7/);
  assert.equal(mismatch.link, undefined);
  assert.equal(context.invoice_ref, null);
  const sameProduct = row.line_items.filter(x => x.catalogItemId === entry.selectedCatalogItemId);
  const accepted = context.line_items.map(x => x.sourceLineId);
  const sum = (lines, key) => lines.reduce((n, line) => n + line[key], 0);
  assert.deepEqual([sum(sameProduct, "expectedQty"), sum(sameProduct, "receivedQty"),
    sum(sameProduct.filter(x => accepted.includes(x.sourceLineId)), "receivedQty"), entry.item.quantity],
    [11, 7, 6, 7]); // billed equals delivered but exceeds accepted by one damaged kg
  const check = checks.buildDeliverySeedFromReceiving(checks.mapReceivingContextRow(bill));
  assert.equal(check.deliveryRef, invoiceRef);
  assert.equal(check.supplierId, bill.supplier_id);
  assert.deepEqual(check.lineItems.map(x => x.catalogItemId), [item.id]);
  assert.deepEqual(Object.keys(bill.line_items[0]).sort(), ["catalogItemId", "name", "sourceLineId", "storageClass"]);
  const [billSeed] = inbound.buildDeliverySeedsFromReceiving(inbound.mapReceivingContextRow(bill));
  assert.equal(billSeed.quantityLabel, undefined);
  const physical = inbound.buildDeliverySeedsFromReceiving(inbound.mapReceivingContextRow(context));
  assert.equal(new Set([...physical, billSeed].map(x => inbound.receivingBatchId(scope.orgId, scope.venueId, x.sourceRef))).size, 3);
  assert.equal(checks.isReceivingConsumed(checks.mapReceivingContextRow(bill), [context.source_ref]), false);
});

test("reject commercial fields and unknown v2 shapes at both readers", () => {
  const { row } = invoice();
  for (const reader of [checks, inbound]) {
    assert.ok(reader.mapReceivingContextRow(row));
    for (const extra of [{ price: 1 }, { unit: "kg" }, { quantity: 7 }]) {
      assert.equal(reader.mapReceivingContextRow({ ...row, line_items: [{ ...row.line_items[0], ...extra }] }), null);
    }
  }
});

test("one accepted line plus new Trace lot and deadline yields reproducible label fields", async () => {
  const { context } = await receive();
  const [seed] = inbound.buildDeliverySeedsFromReceiving(inbound.mapReceivingContextRow(context));
  assert.throws(() => resolveReceivingLotCode("LOT-A, LOT-B"), /one supplier lot/);
  const venueTimeZone = "Australia/Brisbane";
  const deadline = resolveReceivingDeadlineForSave({ input: "10/10/2026", kind: "use_by", source: "manual",
    fallbackIso: "2026-10-08T00:00:00.000Z", venueTimeZone });
  assert.equal(deadline.source, "entered");
  const batch = { ...deadline, supplierBatchCode: resolveReceivingLotCode(" lot-a "), productName: seed.productName,
    supplierName: seed.supplierName, startedAt: seed.receivedAt, batchNumber: "B-01", storage: "chilled",
    notes: "Received: " + seed.quantityLabel, allergens: [] };
  const values = buildLabelValues({ batch, labelType: "delivery", venueTimeZone });
  assert.equal(values.lot_number, "LOT-A");
  assert.equal(values.product_name, item.name);
  assert.equal(values.supplier, supplierName);
  assert.equal(values.notes, "Received: 4 kg");
  assert.equal(values.quantity, undefined); // current receive screen records free text
  assert.ok(values.use_by);
});

test("a catalog declaration change can plan a Shield review, while a specification still needs its own evidence", () => {
  const raw = { id: item.id, org_id: scope.orgId, name: item.name, pack_size: "2 kg", supplier: supplierName,
    allergen_flags: ["milk", "egg"], unit_price_ex_gst: 12, ingredients: "cream, egg", mayContain: ["soy"],
    revision: "r2", sku: "SKU-42" };
  const facts = toCatalogItemFacts(raw);
  assert.equal(facts.packSize, raw.pack_size);
  for (const key of ["unit_price_ex_gst", "ingredients", "mayContain", "revision", "sku"]) assert.ok(!(key in facts));
  const event = { id: "event-a", ownerApp: "onecount", kind: "catalog.allergen_changed",
    occurredAt: time, venueId: scope.venueId, sourceRef: "onecount:catalog_allergen_changed:" + facts.ref,
    payload: { orgId: scope.orgId, catalogRef: facts.ref, catalogId: item.id, name: item.name,
      oldAllergenFlags: ["milk"], newAllergenFlags: facts.allergenFlags } };
  const action = buildAllergenDriftCascade(event, { facts, generatedAt: time });
  assert.deepEqual(action.addedAllergens, ["egg"]);
  assert.equal(action.verificationAction.priority, "critical");
  assert.equal(action.catalogId, item.id);
  assert.deepEqual(toCatalogItemFacts({ ...raw, revision: "r3", ingredients: "milk, oil, egg", mayContain: [] }), facts);
});

test("characterise unknown storage and sub-millisecond timestamps at both readers", async () => {
  const { context } = await receive();
  assert.equal(context.line_items[0].storageClass, "unknown");
  assert.equal(inbound.mapReceivingContextRow(context).lineItems[0].storageClass, "unknown");
  assert.equal(checks.mapReceivingContextRow(context).lineItems[0].storageClass, "unknown");
  const precise = { ...context, last_updated_at: time.replace(".000Z", ".123456+00:00") };
  assert.ok(checks.mapReceivingContextRow(precise));
  assert.equal(inbound.mapReceivingContextRow(precise).lastUpdatedAt, precise.last_updated_at);
  for (const reader of [checks, inbound]) {
    assert.equal(reader.mapReceivingContextRow({ ...context, received_at: "2026-02-30T12:00:00Z" }), null);
  }
});

test("without an owner allocation both apps keep the invoice independently visible", async () => {
  const { context } = await receive();
  const { row } = invoice();
  const contexts = [context, row].map(inbound.mapReceivingContextRow);
  const [a, b] = inbound.buildDeliverySeedsFromReceiving(contexts[0]);
  const remaining = refs => inbound.filterUnconsumedReceivingSeeds(contexts, refs).map(x => x.sourceLineId);
  assert.deepEqual(remaining([b.sourceRef]), [a.sourceLineId, row.line_items[0].sourceLineId]);
  assert.deepEqual(remaining([b.sourceRef, a.sourceRef]), [row.line_items[0].sourceLineId]);
  assert.deepEqual(remaining([context.source_ref]), [row.line_items[0].sourceLineId]);
  const shieldContexts = [context, row].map(checks.mapReceivingContextRow);
  const consumed = checks.buildDeliverySeedFromReceiving(shieldContexts[0]).sourceRef;
  assert.deepEqual(checks.filterUnconsumedReceiving(shieldContexts, [consumed]).map(x => x.id), [row.id]);
});

test("only the exact Trace batch confirms a receipt line back in OneCount", async () => {
  const { context, row } = await receive();
  const [, seed] = inbound.buildDeliverySeedsFromReceiving(inbound.mapReceivingContextRow(context));
  const id = inbound.receivingBatchId(scope.orgId, scope.venueId, seed.sourceRef);
  const data = { id, organizationId: scope.orgId, venueId: scope.venueId, sourceRefs: [seed.sourceRef],
    catalogItemId: seed.catalogItemId, batchNumber: "B-02", status: "active", updatedAt: time };
  const owner = { id, organization_id: scope.orgId, venue_id: scope.venueId, data };
  function read(batches) {
    const client = {
      auth: { getSession: async () => ({ data: { session: { user: { id: scope.userId } } } }) },
      from: table => ({
        select() { return this; }, eq() { return this; }, in() { return this; }, not() { return this; },
        maybeSingle: async () => ({ data: table === "shield_receiving_context" ? context : null }),
        limit: async () => ({ data: table === "trace_batches" ? batches : null }),
      }),
    };
    return status.readTraceReceivingStatus(client, scope, row.id, async () => true);
  }
  const result = await read([owner]);
  assert.deepEqual(result.lines.map(x => [x.sourceLineId, x.state]), [["first", "pending"], ["second", "confirmed"]]);
  assert.equal(result.lines[1].batchId, id);
  assert.equal(status.traceReceivingHandoff("onecount", scope, row.id, "second", result.lines[1]).action, "view_batch");
  assert.equal((await read([{ ...owner, venue_id: "venue-b" }])).state, "conflict");
  assert.equal((await read([{ ...owner, data: { ...data, sourceRefs: [context.source_ref] } }])).state, "conflict");
});

test("require an explicit catalog link or owner mapping before preparing stock", () => {
  const { row } = receipt();
  const original = row.line_items[1];
  function planWith(changes, catalog = [item]) {
    const delivery = { ...row, line_items: [{ ...original, ...changes }] };
    const plan = buildOpsReceivingPlan(delivery, scope, catalog);
    assert.equal(plan.ok, true);
    return plan.lines[0];
  }
  const reviewed = planWith({ catalogItemId: null, oneCountMapping: { catalogItemId: item.id, sourceUnit: "kg" } });
  assert.equal(reviewed.movement.skuId, item.id);
  for (const line of [
    planWith({ catalogItemId: null }),
    planWith({ catalogItemId: null }, [item, { ...item, id: "other-pack" }]),
    planWith({ catalogItemId: "replacement" }),
    planWith({ unit: "ctn" }),
    planWith({}, [{ ...item, orgId: "other-org" }]),
  ]) {
    assert.equal(line.state, "needs_review");
    assert.equal(line.movement, undefined);
  }
  assert.equal(planWith({ expectedQty: 5000, receivedQty: 4000, unit: "g" }).quantity, 4);
});

function compare({row, result}, overrides = {}, count = 1) {
  const { row: bill, entry } = invoice();
  const candidate = { ...scope, reference: bill.invoice_ref, invoiceId: bill.id, supplierId: bill.supplier_id,
    supplierName, fingerprint: "revision-a", lines: [{ sourceLineId: bill.line_items[0].sourceLineId,
      catalogItemId: item.id, quantity: entry.item.quantity * 1000, unit: "g" }], ...overrides };
  return compareReceivingBill(scope, { ...row, status: result.status,
    line_items: row.line_items.map((line, i) => ({ ...line, oneCountResult: result.lines[i] })) },
    [{ ...item, supplierId: "vendor-a" }], Array(count).fill(candidate));
}

test("a confirmed many-line receipt groups just its invoice, preserving both Trace seeds and Shield consumption", async () => {
  const received = await receive(true);
  const { row, context } = received;
  const { row: bill } = invoice();
  const allocation = compare(received).link;
  assert.equal(allocation.pairs.length, 2);
  const owner = { id: row.id, org_id: row.org_id, venue_id: row.venue_id, status: "applied_v2", allocation };
  for (const reader of [checks, inbound]) {
    const docs = [context, bill].map(reader.mapReceivingContextRow);
    const group = rows => groupedReceiving(docs, rows, (physical, invoice) => ({ ...physical, invoiceRef: invoice.invoiceRef }));
    const joined = group([owner]);
    assert.equal(joined.length, 1);
    assert.equal(joined[0].invoiceRef, invoiceRef);
    assert.equal(joined[0].id, context.id);
    for (const rows of [[], [owner, owner], [{ ...owner, venue_id: "venue-b" }],
      [{ ...owner, status: "review_v2" }], [{ ...owner, allocation: { ...allocation, pairs: allocation.pairs.slice(1) } }],
      [{ ...owner, allocation: { ...allocation, pairs: allocation.pairs.map(p => ({ ...p, catalogItemId: "other" })) } }]])
      assert.deepEqual(group(rows), docs);
    if (reader === inbound) {
      const seeds = inbound.filterUnconsumedReceivingSeeds(joined, []);
      assert.equal(seeds.length, 2);
      assert.deepEqual(inbound.filterUnconsumedReceivingSeeds(joined, seeds.map(s => s.sourceRef)), []);
    } else {
      assert.deepEqual(checks.filterUnconsumedReceiving(joined, [checks.buildDeliverySeedFromReceiving(joined[0]).sourceRef]), []);
    }
  }
});

test("ambiguous, substituted, wrong-venue and mismatched units never propose a link", async () => {
  const received = await receive(true);
  for (const overrides of [{ supplierId: "vendor-b" }, { venueId: "other" }, { reference: "unrelated" },
    { lines: [{ sourceLineId: "line", catalogItemId: item.id, quantity: 7, unit: "case" }] }])
    assert.equal(compare(received, overrides).link, undefined);
  assert.equal(compare(received, {}, 2).link, undefined);
  const unlinked = { ...received, row: { ...received.row,
    line_items: received.row.line_items.map(line => ({ ...line, canonicalSupplierId: undefined })) } };
  assert.ok(compare(unlinked).link);
  assert.equal(compare(unlinked, { supplierName: "Different supplier" }).link, undefined);
});

test("withdrawal before replay removes only a paired prompt and a replacement needs its own allocation", async () => {
  const received = await receive(true);
  const { row: bill } = invoice();
  for (const reader of [checks, inbound]) {
    const docs = [received.context, bill].map(reader.mapReceivingContextRow);
    const owner = { allocation: compare(received, { applyId: "old" }).link };
    const event = (operation, applyId, venue = bill.venue_id) => ({
      org_id: bill.org_id, venue_id: venue, owner_app: "onecount", kind: "receiving.applied",
      source_ref: "onecount:invoice:" + applyId,
      payload: { schema: "onecount.receiving-match/v1", orgId: bill.org_id, venueId: venue, operation, applyId,
        invoiceId: bill.id, reference: bill.invoice_ref, supplierId: bill.supplier_id, digest: "a".repeat(64) },
    });
    const apply = event("apply", "old"), undo = event("withdraw", "old");
    const pending = (...events) => pendingReceiving(docs, [owner], events);
    assert.deepEqual(pending(undo, apply), { contexts: [docs[0]], owners: [] });
    assert.deepEqual(pending(undo), { contexts: docs, owners: [] });
    assert.deepEqual(pending(undo, apply, event("apply", "new")), { contexts: docs, owners: [] });
    assert.deepEqual(pending(apply, event("withdraw", "old", "foreign")), { contexts: docs, owners: [owner] });
    assert.deepEqual(pending(), { contexts: docs, owners: [] });
  }
});

test("fresh dish-level signoff restores one service claim only until a change, expiry or withdrawal", () => {
  const service = { org: scope.orgId, venue: scope.venueId, recipe: "r1", version: 3, service: "dinner",
    preparation: "prep-a", claim: "gf", until: "2026-10-06T09:00:00.000Z", ingredients: [
      { line: "i", product: "flour", revision: "v2", lot: "A2", batch: "b", release: "decision-2" },
    ] };
  const recipe = { id:"r1", versionNumber:3, venueId:scope.venueId, dietaryTags:["gf","df"], allergens:[],
    ingredients:[{id:"i", oneCountItemId:"flour"}] };
  const reviewer = { organizationId:scope.orgId, venueIds:[scope.venueId], userId:"reviewer", status:"active",
    role:"manager", displayName:"Demo Reviewer" };
  const response = { id:"review-1", organizationId:scope.orgId, venueId:scope.venueId, type:"food_prep",
    templateId:"dish_service_claim_v1", templateTitle:"Service claim", status:"pass", performedAt:time,
    performedBy:reviewer.userId, performedByName:reviewer.displayName,
    signoff:{ signedByUserId:reviewer.userId, signedByName:reviewer.displayName, signedAt:time, method:"signature" },
    values:[
      { fieldId:"service_inputs", kind:"text", textValue:dishReviewKey(service) },
      { fieldId:"approve_dish_claim", kind:"boolean", boolValue:true },
    ].map(v => ({...v, answeredBy:reviewer.userId, answerMethod:"individual"})) };
  const audit = buildCheckEvidenceAuditBundle(response);
  const owner={organization_id:response.organizationId,venue_id:response.venueId};
  const record={...owner,id:response.id,type:response.type,status:response.status,template_id:response.templateId,
    performed_by:response.performedBy,signer:response.signoff.signedByUserId,inputs:response.values[0].textValue,
    context_field:response.values[0].fieldId,decision:response.values[1].boolValue,answer_field:response.values[1].fieldId};
  const events=[audit.checkAudit,audit.signoffAudit].map(e=>({...owner,id:e.id,actor_id:e.actorId,
    subject_id:e.subjectId,subject_type:e.subjectType,event_type:e.eventType}));
  const history=(rows,dish=recipe)=>dishReviewNotices(scope.orgId,dish,[record],rows,Date.parse(time))[0];
  assert.equal(history(events).status,"Signed review recorded");
  assert.equal(history(events.slice(1)).status,"Check evidence in Shield");
  assert.equal(history(events,{...recipe,versionNumber:4}).status,"Recipe changed");
  const withdrawn={...owner,id:"evt:dish-withdraw:"+response.id,event_type:"signoff",subject_type:"dish_service_withdrawal",subject_id:response.id};
  assert.equal(history([withdrawn,...events]).status,"Withdrawn by Shield");
  assert.throws(()=>history([...events,{...withdrawn,venue_id:"foreign"}]));
  const proof = { reviewer, response, audit, currentDecision:response.id, restrictions:"clear", lastChanged:time, now:time };
  const decision = reviewedDishClaim(service, proof);
  assert.ok(decision);
  const live = {...service, now: time};
  assert.deepEqual(serviceDietaryPresentation(recipe, live, decision), {visible:["gf"], withheld:["df"]});
  assert.deepEqual(dietaryPresentation(recipe).visible, []);
  for (const change of [{ currentDecision:null }, { restrictions:"unknown" }, { restrictions:"blocked" },
    { now:service.until }, { lastChanged:service.until }, { reviewer:{...reviewer,role:"staff"} },
    { reviewer:{...reviewer,venueIds:["foreign"]} }, { audit:{...audit,signoffAudit:null} },
    { response:{...response,templateId:"lot_review"} }, { response:{...response, values:[]} }])
    assert.equal(reviewedDishClaim(service, {...proof,...change}), null);
  for (const change of [{claim:"df"},{version:4},{venue:"foreign"},{preparation:"other"},{service:"lunch"}])
    assert.equal(reviewedDishClaim({...service,...change},proof), null);
  for (const key of Object.keys(service.ingredients[0])) {
    const ingredients = [{...service.ingredients[0],[key]:"changed"}];
    assert.equal(reviewedDishClaim({...service,ingredients},proof),null);
    assert.deepEqual(serviceDietaryPresentation(recipe,{...live,ingredients},decision).visible,[]);
  }
  for (const change of [{allergens:["gluten"]},{versionNumber:4},{ingredients:[...recipe.ingredients,{id:"new"}]}])
    assert.deepEqual(serviceDietaryPresentation({...recipe,...change},live,decision).visible,[]);
  for (const now of [service.until, "invalid", "2026-10-06T06:00:00.001Z"])
    assert.deepEqual(serviceDietaryPresentation(recipe,{...live,now},decision).visible,[]);
});

test("a damaged part cannot create stock or Trace custody even on replay", async () => {
  const {row,result,context} = await receive(false,undefined,1.25);
  const index = row.line_items.findIndex(l => l.sourceLineId === "first~rejected");
  assert.equal(row.line_items[index].receivedQty,1.25);
  assert.equal(result.lines[index].state,"excluded");
  assert.equal(result.lines[index].reason,"damaged");
  assert.equal(context.line_items.find(l=>l.sourceLineId==="first").quantityLabel,"2.75 kg");
  assert.equal(context.line_items.some(l=>l.sourceLineId==="first~rejected"),false);
  for (const qty of [-1,0,4,5,0.0000001]) assert.throws(()=>receipt(scope.venueId,false,undefined,qty));
});

test("damage stays with the substitute and leaves the original quantity intact", async () => {
  const actual = { ...item, id: "sub", name: "New sauce", packs: { count: 3, perPack: 0.75, original: 1.75 } };
  const { row, result, context } = await receive(false, actual, 0.75);
  const rejected = row.line_items.findIndex(l => l.sourceLineId === "first~replacement~rejected");
  assert.equal(row.line_items[rejected].catalogItemId, actual.id);
  assert.equal(result.lines[rejected].state, "excluded");
  assert.equal(context.line_items.find(l => l.sourceLineId === "first").quantityLabel, "1.75 kg");
  assert.equal(context.line_items.find(l => l.sourceLineId === "first~replacement").quantityLabel, "1.5 kg");
  assert.equal(context.line_items.some(l => l.sourceLineId.endsWith("~rejected")), false);
  assert.throws(() => receipt(scope.venueId, false, actual, 2.5));
});
