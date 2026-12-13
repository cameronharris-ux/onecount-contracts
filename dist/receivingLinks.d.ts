/** Only an explicit owner link may combine the two immutable documents for presentation. */
export type ReceivingAllocation = {
    version: 1;
    applyId?: string;
    receiptId: string;
    invoiceId: string;
    supplierId: string;
    pairs: {
        receiptLine: string;
        invoiceLine: string;
        catalogItemId: string;
    }[];
};
type Context = {
    id: string;
    schemaVersion?: string;
    sourceRef: string;
    organizationId: string;
    venueId?: string | null;
    invoiceRef?: string;
    supplierId?: string;
    lineItems: readonly {
        sourceLineId?: string;
        catalogItemId?: string;
    }[];
};
export declare const RECEIVING_ALLOCATION_COLUMNS = "id,org_id,venue_id,status,allocation:line_items->0->oneCountInvoiceLink";
export declare const ALLOCATION_INVOICE_KEY = "line_items->0->oneCountInvoiceLink->>invoiceId";
/** Refuse partial coverage, multiple owners, repeated source IDs or changed product identity. */
export declare function receivingPairsMatch(receipt: Context, invoice: Context, link: unknown): boolean;
/** Retain all separate records on lookup failure. Never infer identity from names, dates or totals. */
export declare function groupedReceiving<T extends Context>(contexts: T[], rows: readonly unknown[], attach: (physical: T, invoice: T) => T): T[];
/** Advisory projection for pending suggestions only. Never mutate a document or evidence.
 * A withdrawal outranks replay for that apply ID, including on out-of-order delivery.
 * Legacy allocations remain readable. An incomplete query must leave records separate. */
export declare function pendingReceiving<T extends Context>(contexts: T[], owners: readonly unknown[], events: readonly unknown[]): {
    contexts: T[];
    owners: unknown[];
};
export {};
