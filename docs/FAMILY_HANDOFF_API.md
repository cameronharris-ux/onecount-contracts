# Family handoff API

This additive API leaves the v0.6.0 exports, native schemes and legacy fallbacks
unchanged. It is a pure transport and presentation contract. Receivers still
authorize the signed-in account and read the actual owning record in the
requested organization and venue before opening or changing it.

## Intent

```ts
const intent: FamilyHandoffIntentV1 = {
  schemaVersion: "onecount.family-handoff/v1",
  sourceApp: "onecount",
  targetApp: "trace",
  orgId: "org-1",
  venueId: "venue-1",
  sourceRef: "onecount:invoice:invoice-1",
  sourceLineId: "line-2", // optional
  targetRef: "trace:batch:batch-1", // optional when the owning record is known
  action: "view_batch",
  correlationId: "handoff-1",
};
```

`sourceApp` and `targetApp` use canonical five-product `OwnerApp` values.
`playbook:recipe:<id>` references remain valid when the owner is Ops; `playbook`
is not accepted as a new app identity. Source references must belong to
`sourceApp`; target references must belong to `targetApp` and the action's
record type. This checks ownership vocabulary, not database authorization.

| Action | Target app | Allowed target/confirmation entity |
| --- | --- | --- |
| `receive` | `ops` | `delivery`, `receiving`, `order` |
| `reconcile_receiving` | `onecount` | `delivery`, `receiving` |
| `create_batch` | `trace` | `batch` |
| `view_batch` | `trace` | `batch` |
| `check_asset` | `shield` | `equipment` |
| `count_area` | `onecount` | `area` |
| `provide_proof` | `shield` | `submission`, `check`, `evidence` |
| `view_task` | `ops` | `task` |
| `cost_recipe` | `onecount` | `recipe` |
| `view_recipe` | `ops` | `recipe` |

Pulse can originate a handoff to an owning product. It has no mutation action
in this lifecycle. No arbitrary `returnUrl` or destination field is permitted.
Return navigation can be derived from the source owner and reference after
authorization, with the same correlation ID.

## Validation and URLs

- `validateFamilyHandoffIntent(value: unknown)` returns
  `{ ok: true, intent } | { ok: false, reason }`.
- `buildFamilyHandoffUrl(intent)` returns a canonical existing-scheme URL such
  as `onecounttrace://family-handoff?...`, or `null` for invalid runtime input.
- `buildFamilyHandoffWebUrl(intent)` returns the fixed first-party
  `https://onecount.ai/family-handoff?...` route carrying the identical intent,
  or `null`. It accepts no configurable host or redirect.
- `parseFamilyHandoffUrl(value: unknown)` accepts these exact native/web
  forms and returns the same discriminated validation result.
- `isFamilyHandoffScope(intent, { orgId, venueId })` verifies an exact match.
  It does not switch tenants or prove membership.

The flat encoded query retains every intent field. Unknown fields, credentials
as fields or URL userinfo, duplicate keys (including encoded aliases), fragments,
malformed escapes, wrong owner/action/scheme, unknown versions and oversized
input fail closed. Scope and source-line IDs are 1–256 ASCII identifier
characters, including namespaced colons; correlation IDs are 1–128 characters.
References use a known owner and a 1–64 character entity and are bounded to 1536
characters in total, matching Ops committed receiving refs. Namespaced or
percent-encoded colon-separated record IDs are supported. URLs are capped at
16384 characters, allowing both bounded references and scope IDs to survive URL
encoding without truncation. An explicitly present optional field must contain a valid
identifier; omit unavailable optional fields rather than assigning `undefined`.
Only IDs belong in these fields. Callers must never put auth tokens or personal
payloads into identifiers.

Reasons are `invalid_shape`, `unsupported_version`, `invalid_scope`,
`invalid_reference`, `invalid_action`, `invalid_correlation`, `invalid_url`, and
`ambiguous_query`. Rejection results contain no raw rejected payload.

The old `webFallbackForTarget` retains its original root-page behavior. New
handoff launchers must use `buildFamilyHandoffWebUrl`, otherwise context will be
lost. These builders do not imply that a consumer route has been shipped.

## Confirmation is separate from opening an app

```ts
const confirmation: FamilyHandoffConfirmationV1 = {
  schemaVersion: "onecount.family-handoff-confirmation/v1",
  ownerApp: "trace",
  orgId: "org-1",
  venueId: "venue-1",
  correlationId: "handoff-1",
  recordRef: "trace:batch:batch-1",
  confirmedAt: "2026-09-08T11:59:00.000Z",
};
getFamilyHandoffProgress(intent, { openedApp: true, confirmation });
// { launch: "opened", status: "completed" }
getFamilyHandoffProgress(intent, { openedApp: true });
// { launch: "opened", status: "pending" }
```

Obtain confirmation from an authenticated read of the owning record. Never
accept it from URL parameters or derive it from a successful launcher call.
The helper validates schema, exact owner, scope, correlation ID, owning record
type, target reference when provided, and a valid confirmation timestamp. It
cannot authenticate a caller-supplied object or establish that the domain work
was completed: the owning adapter must issue confirmation only after observing
the requested action's actual result. A receipt for another venue, correlation
or record leaves the handoff pending. Unknown receipt fields are rejected.

## Freshness

```ts
getFamilySnapshotFreshness({
  connected: true,
  pending: false,
  occurredAt: snapshot.calculatedAt,
  ttlMs: costingSnapshotTtlMs, // explicit owner/domain policy, no universal TTL
  nowMs: Date.now(), // optional; injectable for deterministic checks
});
// { status: "current" | "stale" | "unavailable" | "not_connected" | "pending",
//   ageMs: number | null }
```

Use the source's calculation/review/custody timestamp, not the time a fetch
finished. `not_connected` takes precedence, then `pending`; available snapshots
are `current` through the inclusive TTL boundary and `stale` afterward. Missing
or invalid timestamps, future timestamps and nonpositive/nonfinite TTLs are
`unavailable`. RFC3339 timestamps support UTC, explicit offsets and up to six
fractional digits, including PostgreSQL source timestamps. Calendar overflow
and invalid timezone offsets are rejected. `current` describes freshness only;
it does not mean live streaming, completed work or verified compliance.

## Local verification

Run `npm run build` then `npm test`. `scripts/family-handoff.test.mjs` contains
the cross-owner intent, rejection, round-trip, confirmation and freshness
fixtures. There are no network, native-app, storage or account operations in
these helpers or tests.

Version 0.7.1 adds exact Pulse NFC equipment and area navigation. Equipment or area lookup and opening the owner remains pending; only an authenticated owner read of the requested completed work can confirm it. Bare local demo asset/area IDs are never canonical references.

### Receiving across local checkouts

Pulse sends `ops:delivery:<id>`. Ops also accepts the historical
`ops:receiving:<id>` and keeps the incoming reference for confirmation.
An order ID cannot stand in for a delivery ID. OneCount needs a catalog ID
or a reviewed mapping and compatible units before posting a movement.

Use the following sibling layout with each project's locked dependencies.
The package and the apps must agree on the contracts distribution.

```text
onecount-contracts/
One-Count/one-count-app/
One-Count/onecount-site/
OneCount-Playbook/
OneCount-Shield/
OneCount-Trace/
OneCount - Pulse/
```

From `onecount-contracts`, run the following with Node 22.22.3 after building
the package. These tests exercise the real sibling modules with synthetic data.

```sh
node --experimental-transform-types --test scripts/verify-receiving-roundtrip.mjs
node scripts/verify-event-taxonomy.mjs
```

For the separate lot and recall rehearsal, run `sh scripts/test-lot-decisions.sh`
in Trace with a cached `postgres:17-alpine` image. This also loads the site's
`lib/queries/enterprise-safety.ts` and needs the site's installed dependencies.
The database is disposable and runs without networking.
