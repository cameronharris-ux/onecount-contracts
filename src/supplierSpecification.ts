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

function text(value: unknown, max = 256): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max &&
    value.trim() === value && !/[\u0000-\u001f]/.test(value);
}

function flags(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 64 && value.every(flag => text(flag, 100)) &&
    new Set(value.map(flag => flag.toLowerCase())).size === value.length;
}

export function isSupplierRevision(value: unknown): value is SupplierRevision {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 13) return false;
  const r = value as SupplierRevision;
  return text(r.revision, 80) && text(r.sku) && text(r.pack) && text(r.supplierId) &&
    text(r.ingredients, 4096) && text(r.evidenceRef) && text(r.lots) && text(r.venueId) &&
    text(r.recordedBy) && text(r.recordedAt) && Number.isFinite(Date.parse(r.recordedAt)) &&
    new Date(r.recordedAt).toISOString() === r.recordedAt && text(r.effectiveFrom) &&
    /^\d{4}-\d{2}-\d{2}$/.test(r.effectiveFrom) && Number.isFinite(Date.parse(r.effectiveFrom)) &&
    new Date(r.effectiveFrom).toISOString().slice(0, 10) === r.effectiveFrom &&
    flags(r.contains) && flags(r.mayContain) &&
    !r.contains.some(a => r.mayContain.some(b => a.toLowerCase() === b.toLowerCase()));
}

export function readSupplierSpecification(value: unknown, orgId: string, catalogItemId: string): SupplierSpecification | null {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 4) return null;
  const spec = value as SupplierSpecification;
  return spec.schema === "onecount.supplier-declaration/v1" && text(orgId) && text(catalogItemId) &&
    spec.orgId === orgId && spec.catalogItemId === catalogItemId &&
    Array.isArray(spec.revisions) && spec.revisions.length > 0 && spec.revisions.every(isSupplierRevision) &&
    new Set(spec.revisions.map(r => r.revision)).size === spec.revisions.length ? spec : null;
}
