/** Price-free, reviewed manufacturer declaration. A source for Shield review, never a compliance decision. */
export interface SupplierRevision {
    revision: string;
    supplierId: string;
    sku: string;
    pack: string;
    ingredients: string;
    contains: string[];
    mayContain: string[];
    evidenceRef: string;
    effectiveFrom: string;
    lots: string;
    recordedAt: string;
    venueId: string;
    recordedBy: string;
}
export interface SupplierSpecification {
    schema: "onecount.supplier-declaration/v1";
    orgId: string;
    catalogItemId: string;
    revisions: SupplierRevision[];
}
export declare function isSupplierRevision(value: unknown): value is SupplierRevision;
export declare function readSupplierSpecification(value: unknown, orgId: string, catalogItemId: string): SupplierSpecification | null;
