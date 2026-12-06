# OL-3C Technical compatibility preparation

Repository-only candidate on source base `a229003b7725d3a1664467702a9ab29edfff99ba`. Keep draft; do not merge or deploy independently of the consolidated shared-access correction. No hosted calls, records, policies, account enrollment, activation, General_apps changes or additional expenditure are part of this preparation.

## Active source and exact dependencies

The active `index.html` contains the application module. It already has its own Technical Auth client and Google sign-in. This candidate keeps that client, origin-specific session storage, existing account identities and callback URL. It pins the previously floating Supabase CDN SDK to 2.120.0. `ol3c/verified-rest.mjs` is byte-identical to the consolidated KG adapter. A factory reuses the already-created Technical client, so no second Auth client or token transfer is introduced.

Observed source operations: `vocabulary` (GET), `user_markings` (GET/POST upsert).

These names come from public checked-in callers, not a production catalog inventory or an approval to make content public. All other endpoints are denied by this source adapter. Temporary/historical HTML copies and conversion scripts remain unchanged; if any are deployed or actively downloaded, they remain an explicit coverage dependency before server enforcement. This PR does not retire those copies.

## Operation and preservation behavior

Every load verifies the current confirmed, non-anonymous Technical account through Auth. One lease pins all reads in the operation, and private data is published only after the final lease and page-generation checks. Auth changes, a silent account change, rejected verification or HTTP denial cannot leave old private data displayed. Sign-out holds presentation before awaiting the server and does not clear local data.

The existing marking key remains `(user_id, kanji)` and the original owner is the verified Technical UID. The paginated vocabulary and markings load publishes together after a final lease check.

Each requested mutation captures its original owner and payload before awaiting network work. A unique immutable local intent is stored before dispatch; different tabs cannot overwrite each other's intent, including edits to the same target. A matching returned representation and unchanged session are required before a separate acknowledgement receipt is written. The source does not claim a save on an empty or mismatched response. A storage failure blocks dispatch and retains the intent in memory with a keep-this-tab-open message.

An uncertain response retains the original intent and holds private presentation. This also covers a silent account change during a write, which can surface as an uncertain response without an Auth event. A further action on the same unresolved target is also retained but is not sent automatically. No operation is reassigned to a different account, no local store is deleted, and no server owner or record ID is rewritten. Original intents/receipts remain available for private reconciliation; this is not an automatic replay engine. Local storage cannot provide an atomic cross-tab/server compare-and-swap, and legacy aggregate/log tables have no durable idempotency contract. Reconciliation and concurrent-owner compatibility remain rollout gates. The base page has no service-worker/IndexedDB offline-pack system to migrate.

## Combined validation

`node --test ol3c/compatibility.test.mjs` passes **12 actual-source fixture checks**. The test extracts and executes the real page class with fictional Auth/HTTP, covering the complete read chain, original payloads, no signed-out dispatch, no-event rejection, silent account switching, delayed response fencing, confirmed versus uncertain writes, local storage failure and two-tab preservation. The shared canonical transport's independent tests remain in KG. The Japanese page additionally checks retained handwriting/results, original-owner restore, newer story drafts and non-replayed log inserts.

PR-only CI repeats the actual-source suite at the exact proposed head. The base repository contains historical `Scrap/N1_goi` and `Scrap/N3_goi` gitlinks without `.gitmodules` URLs, which breaks the standard checkout action's credential-cleanup submodule walk. CI therefore fetches the exact public commit without credentials or submodules; the historical gitlinks remain unchanged. No test contacts Technical, Google or another hosted provider. These fixtures do not prove OAuth callback acceptance, current server grants, actual browser/device updates or private Storage byte delivery.

## Coordinated holds

Private trusted identities and public/reference classification remain separate owner decisions. Exact object grants/RLS, views/routines/sequences/default privileges, deployed-source inventory, original-owner compatibility and the eventual coordinated rollback must be approved and rehearsed before enforcement. Existing deployed access is unchanged by this candidate.

Branch-specific `vercel.json` disables this branch's Git deployment. Publication commits carry `[CF-Pages-Skip]`. These controls are repository-preparation safeguards, not approval to merge, deploy or activate friend access.

## Legacy source contract and alternative route preparation

The original Process schema is historical setup material, not a migration
instruction. In particular it contains destructive DROP statements and its
original marking key is `(user_id, word_id)`, whereas the actual page and its
later historical copy use `(user_id, kanji)`. Recreating that schema is not an
appropriate compatibility fix.

The existing runtime imports only the immutable legacy route profile from
`ol3c/goi-routes.mjs`. The proposed prefixed profile uses the relation names
already referenced by the companion Japanese Study candidate, preserving the
actual GOI fields, page-to-week transformation, UID filter, kanji marking key
and returned-row acknowledgement. It is exercised only by isolated fixtures;
there is no runtime selection, anonymous retry, automatic fallback, generic
mapping or migration of old intent bytes. A missing relation produces a clear
source-unavailable hold rather than suggesting another Google sign-in is a
schema repair. It does not reveal private rows or activate the alternative.

Matching names and compatible column/unique-key shapes cannot establish that
two collections are the same dataset, that original marking identities should
be shared, or that editing a GOI mark should change another application's
mark. Those semantic and original-owner decisions remain private review
requirements before changing the active profile. No public-content or trusted
identity classification is inferred. Do not run the historical schema or
rewrite existing data.

The retained intent scan now treats unreadable original-owner receipts and
invalid acknowledgement pairs as unresolved, preserves original bytes, and
prevents new mutation dispatch until reconciliation. A new proposal is still
retained. An old-profile unresolved marking also holds the same marking in the
proposed profile because its semantic target and owner partition have not
changed. No mutation can be made for an unloaded collection or absent word.
Other owners' retained work is not read or reassigned. The local journal is
still not a database transaction or a cross-tab locking protocol.

New actual-page regressions cover both profiles, missing sources at either
read step, exact original request shape, held old-profile retries, corrupt
intent/acknowledgement preservation, and unloaded/unknown-word write denial.
All Auth and HTTP are fictional. No production route is changed by the
candidate or its tests.

## Complete retained vocabulary and marking reads

The retained archive review reported 4,159 prefixed vocabulary rows and 3,753 original-owner marking rows, including unmatched keys. The previous single marking request could silently stop at a gateway limit. The candidate now requires exact visible counts on every page, advances by the actual returned size (not a guessed server limit), checks unique vocabulary IDs and marking keys, validates the returned marking owner and original 0–5 scale, and publishes only the complete verified result. An unmatched marking and an explicit zero remain present; no mark is deleted, reassigned or filtered out just because its vocabulary key is absent. Missing count headers, repeated keys, count drift, malformed ownership or premature empty pages hold the entire load rather than claiming that progress is missing. The actual-source fixture exercises the retained structural counts with fictional data and a lower server page cap, invalid pages and a late account change.

The original marking mutation, retained intent storage, and route selection are unchanged. The legacy profile remains the sole active profile; prefixed compatibility is still fixture-only and semantic equivalence is not established. Exact counts and duplicate detection do not provide a database snapshot under concurrent edits, prove all owner-visible rows against the actual catalog, or authorize production publication. Actual hosted PostgREST count behavior, legacy ownership, dataset semantics and installation remain HOLD. No hosted read/write was performed.


## Retained historical marking compatibility

A structurally complete, verified owner collection may contain an unsupported historical scalar marking. Do not turn that into a full collection rejection or a replacement rating. The reader retains its exact value and key, renders a separate display-only held category, excludes it from ordinary marking filters/counts, and refuses both zero and nonzero rating writes for the held word. Missing marking fields, malformed objects, duplicate keys, owner mismatches and count errors still hold the whole read. The original zero mutation and route selection are unchanged. Fixture tests use fictional rows only. This follow-up is coordinated OL-3C repository preparation; no automatic record repair, ownership remapping, route activation, deployment or independent merge is authorized.
