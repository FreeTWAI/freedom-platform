# Public member-card help cases

A current public member card accepts a visitor's question without signup. The
owner can open **名片收到的聯絡** on their authenticated card or under
**Settings → 個人資料**, reply with their email client and close the case.
The inbox only loads when the owner expands it. Collapsing it removes the
messages from the page. Closing or rotating the public card stops new intake
and public retries. Previously received cases remain in the owner's Settings
inbox. Visitors provide their own email addresses without verification.
No Odoo account or intermediary forwarding is created.

## OrgSlave integration

Link to the existing `https://freetwai.com/member-cards/<token>#help`. There is no
cross-origin write API. `GET /api/v1/public/member-cards/<token>` returns
`contact_cases_available: true` only on a version containing this feature. A
consumer must verify the live capability before describing the link as an open
case action; otherwise describe it as viewing/contacting the public card.

- `POST /api/v1/public/member-cards/:token/cases`: same-origin JSON with
  `{ request_id, name, email, message, website: "" }`. `request_id` is a UUID kept
  for retries. Name: 1–80 characters; email: valid and at most 200; message:
  10–3000. The same token, identity and message replay one receipt. Changed
  content under the same request ID returns 409. Revocation is checked before
  replay. Successful receipt: `{ case_id, status: "received",
  notification_status: "pending" | "sent" | "unavailable" }`; no owner address
  or requester content is returned.
- `GET /api/v1/me/member-card-cases?offset=0`: active member session, owner and
  community scoped, 50 entries per page and `next_offset` (null at end).
- `POST /api/v1/me/member-card-cases/:id/close`: active owner session, same-origin
  and CSRF required. Idempotently sets state to closed. Other owners receive 404.

Intake uses persistent limits of three **new** cases per network per hour and
100 globally per hour. Invalid requests and exact retries do not consume the
new-case budget. Network identity comes from the existing trusted host adapter;
client-supplied forwarding headers do not establish it. Bodies retain the host's
bounded JSON and origin checks. Public URLs and the case request UUID do not
permit inbox access. Responses use no-store.

## Migration and delivery

Append-only migration `222_member_card_cases.sql` adds one table and two indexes.
Apply it through the existing approved migration/release process before deploying
this source. No existing table or data is rewritten. Existing production grants
must include the new application table through the standard grants process.
Do not roll back by dropping case data; preserve it if rolling back the app.

The existing `eventEmailSender` host port / Cloudflare `EMAIL` binding sends a
short notification to the owner, with an authenticated inbox link and case ID.
It does not send the visitor's name, email, or question to the mail provider.
Absent sender configuration or an unverified owner email, intake still persists
with `unavailable`, and the UI clearly says email notifications are not enabled.
The sender never delivers to an unverified owner address. Installing a sender allows the Worker
scheduled sweep to pick up these records. Native Node deployments need a supplied
sender and a scheduled call to `deliverMemberCardCases`; no SMTP environment
variables or new public relay are introduced by this feature.

The outbox uses five-minute attempt leases, bounded sweeps and a 30-minute retry
after failure. Locks are committed before external mail I/O. An attempt counter
fences late completions. Delivery is at-least-once: a process crash after provider
acceptance but before the receipt may produce a duplicate notification. A case
is never lost because email failed. External errors and mail secrets are not
returned to visitors or logged by the domain code.

## Validation

`tests/runtime/member-card-cases.test.ts` runs against disposable PostgreSQL and
covers concurrent receipt replay, access/CSRF/origin denial, revocation, hourly
limits, conflicting retries, pagination, durable delivery and mail/DB concurrency.
`tests/e2e/member-card-cases.spec.ts` starts the real HTTP server and PostgreSQL,
uses Chromium to submit as a guest, drops the first response after persistence,
retries, reads and closes as owner, reloads, checks 390/768/1440 widths, and checks
the Settings inbox after card revocation. Local mail is captured, not delivered
to real members. These tests do not establish production deployment or external
email-provider acceptance.
