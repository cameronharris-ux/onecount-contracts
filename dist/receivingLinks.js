"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ALLOCATION_INVOICE_KEY = exports.RECEIVING_ALLOCATION_COLUMNS = void 0;
exports.receivingPairsMatch = receivingPairsMatch;
exports.groupedReceiving = groupedReceiving;
exports.pendingReceiving = pendingReceiving;
exports.RECEIVING_ALLOCATION_COLUMNS = "id,org_id,venue_id,status,allocation:line_items->0->oneCountInvoiceLink";
exports.ALLOCATION_INVOICE_KEY = "line_items->0->oneCountInvoiceLink->>invoiceId";
function record(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
}
function lineKey(line) {
    return line.sourceLineId && line.catalogItemId ? JSON.stringify([line.sourceLineId, line.catalogItemId]) : null;
}
/** Refuse partial coverage, multiple owners, repeated source IDs or changed product identity. */
function receivingPairsMatch(receipt, invoice, link) {
    if (!record(link) || link.version !== 1 || !Array.isArray(link.pairs) || !link.pairs.length ||
        !receipt.organizationId || !receipt.venueId || receipt.organizationId !== invoice.organizationId ||
        receipt.venueId !== invoice.venueId || receipt.id !== link.receiptId || invoice.id !== link.invoiceId ||
        receipt.schemaVersion !== "onecount.receiving-context/v1" || !receipt.id.startsWith("rcx_ops_") ||
        receipt.sourceRef !== "onecount:receiving:" + receipt.id ||
        invoice.schemaVersion !== "onecount.receiving-context/v2" || !invoice.id.startsWith("rcx_") ||
        invoice.sourceRef !== "onecount:invoice:" + invoice.id.slice(4) || !invoice.invoiceRef ||
        typeof link.supplierId !== "string" || !link.supplierId ||
        (invoice.supplierId !== undefined && invoice.supplierId !== link.supplierId))
        return false;
    const expected = (ctx) => new Set(ctx.lineItems.map(lineKey));
    const left = expected(receipt), right = expected(invoice);
    for (const ctx of [receipt, invoice]) {
        if (!ctx.lineItems.length || new Set(ctx.lineItems.map(l => l.sourceLineId)).size !== ctx.lineItems.length)
            return false;
    }
    const seen = new Set();
    for (const pair of link.pairs) {
        if (!record(pair) || typeof pair.receiptLine !== "string" || typeof pair.invoiceLine !== "string" ||
            typeof pair.catalogItemId !== "string" || seen.has(pair.receiptLine) ||
            !left.delete(JSON.stringify([pair.receiptLine, pair.catalogItemId])) ||
            !right.has(JSON.stringify([pair.invoiceLine, pair.catalogItemId])))
            return false;
        seen.add(pair.receiptLine);
    }
    return !left.size && new Set(link.pairs.map(p => p.invoiceLine)).size === right.size;
}
/** Retain all separate records on lookup failure. Never infer identity from names, dates or totals. */
function groupedReceiving(contexts, rows, attach) {
    const replacements = new Map();
    const grouped = new Set();
    for (const bill of contexts) {
        if (bill.schemaVersion !== "onecount.receiving-context/v2")
            continue;
        const candidates = rows.filter(r => record(r) && record(r.allocation) && r.allocation.invoiceId === bill.id);
        const row = candidates[0];
        if (candidates.length !== 1 || !record(row) || row.status !== "applied_v2" ||
            row.org_id !== bill.organizationId || row.venue_id !== bill.venueId ||
            rows.filter(other => record(other) && other.id === row.id).length !== 1 ||
            contexts.filter(x => x.id === bill.id).length !== 1)
            continue;
        const matching = contexts.filter(x => x.id === "rcx_ops_" + row.id);
        if (matching.length !== 1 || !receivingPairsMatch(matching[0], bill, row.allocation))
            continue;
        grouped.add(bill);
        replacements.set(matching[0], attach(matching[0], bill));
    }
    return contexts.filter(ctx => !grouped.has(ctx)).map(ctx => replacements.get(ctx) ?? ctx);
}
/** Advisory projection for pending suggestions only. Never mutate a document or evidence.
 * A withdrawal outranks replay for that apply ID, including on out-of-order delivery.
 * Legacy allocations remain readable. An incomplete query must leave records separate. */
function pendingReceiving(contexts, owners, events) {
    const withdrawn = new Set();
    const current = new Map();
    for (const bill of contexts) {
        if (bill.schemaVersion !== "onecount.receiving-context/v2" || !bill.invoiceRef || !bill.venueId ||
            !bill.organizationId || bill.sourceRef !== "onecount:invoice:" + bill.id.slice(4))
            continue;
        const applied = new Set();
        const removed = new Set();
        for (const event of events) {
            if (!record(event) || !record(event.payload) || event.org_id !== bill.organizationId ||
                event.venue_id !== bill.venueId || event.owner_app !== "onecount" || event.kind !== "receiving.applied")
                continue;
            const p = event.payload;
            if (p.schema !== "onecount.receiving-match/v1" || p.orgId !== bill.organizationId ||
                p.venueId !== bill.venueId || p.invoiceId !== bill.id || p.reference !== bill.invoiceRef ||
                typeof p.applyId !== "string" || !p.applyId || event.source_ref !== "onecount:invoice:" + p.applyId)
                continue;
            if (p.operation === "withdraw")
                removed.add(p.applyId);
            if (p.operation === "apply" && typeof p.digest === "string" && /^[a-f0-9]{64}$/.test(p.digest) &&
                (!bill.supplierId || bill.supplierId === p.supplierId))
                applied.add(p.applyId);
        }
        const active = new Set([...applied].filter(id => !removed.has(id)));
        if (applied.size && !active.size)
            withdrawn.add(bill.id);
        if (applied.size || removed.size)
            current.set(bill.id, active);
    }
    return {
        contexts: contexts.filter(c => c.schemaVersion !== "onecount.receiving-context/v2" || !withdrawn.has(c.id)),
        owners: owners.filter(row => {
            if (!record(row) || !record(row.allocation))
                return false;
            const link = row.allocation;
            if (typeof link.invoiceId !== "string")
                return false;
            const active = current.get(link.invoiceId);
            if (link.applyId === undefined)
                return !active;
            return typeof link.applyId === "string" && active?.size === 1 && active.has(link.applyId);
        }),
    };
}
