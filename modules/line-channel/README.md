# LINE channel operator runbook

Default OFF. No LINE account, channel, deployment or device verification is implied.
The existing portal runs unchanged inside LINE after the isolated LIFF entry creates
the same member session as password login. LINE never creates accounts or imports profiles.

## Console setup (manual)

1. Create a LINE Official Account, its Messaging API channel, and a LINE Login channel
   under **one provider**. Subjects differ between providers; never merge by a profile or email.
2. Add a LIFF app on the Login channel: endpoint `https://<origin>/liff`, size **Full**,
   scope **openid**. Use a separate endpoint/configuration for each environment.
3. Configure Messaging API webhook `https://<origin>/api/v1/line/webhook`, enable webhook
   delivery, and review OA Manager automatic greetings/replies so they do not duplicate
   the API reply. Complete LINE channel publication/test-user permissions as applicable.
4. Migration **219** ships with this module and the repository's migration frontier
   already includes it; the release owner applies it through the normal release.
5. Install environment settings on each Node/Worker host, then opt in explicitly.

## Settings

- `FREEDOM_LINE_ENABLED=true` exactly, `LINE_LOGIN_CHANNEL_ID`, `LINE_LIFF_ID`: all required.
- `LINE_MESSAGING_CHANNEL_SECRET`: optional secret; without it webhook returns 404.
- `LINE_MESSAGING_CHANNEL_ACCESS_TOKEN`: optional secret; without it events are deduped
  but no replies are sent. Keep both messaging credentials server-side.
- Existing `TOTP_ENCRYPTION_KEY` is required for members who enabled platform TOTP.
- Injected Node option `lineEnabled:true, line:{channelId,liffId,channelSecret?,accessToken?,transport?}`
  is for the existing host/test composition. Worker reads bindings only.

Public config: `/api/v1/site` → `line_enabled`; enabled `/api/v1/auth/line/config`
returns only `{enabled:true,liff_id}`. Every LINE API path returns 404 when OFF.

## Enable (after the console setup)

[`.env.example`](.env.example) lists the five settings and where each value is found in
the LINE Developers Console. The switch alone changes nothing: LINE stays off while
`LINE_LOGIN_CHANNEL_ID` or `LINE_LIFF_ID` is empty.

**Node host** (local or self-hosted). Copy the example to `modules/line-channel/.env`
(ignored by git), fill it in, and start the host with it:

```sh
npx tsx --env-file=modules/line-channel/.env apps/platform-api/src/server.ts
```

This is `npm start` with the file loaded. Variables already set in the environment win
over the file. Check with `curl -s <origin>/api/v1/site`: `line_enabled` is `true`.

**Cloudflare Worker** (`staging-next`, then `next`), by the release owner. A release
changes only boolean `FREEDOM_*_ENABLED` variables, so there are two parts:

1. Install the four values on the Worker with the private overlay, one command each
   (`LINE_LOGIN_CHANNEL_ID`, `LINE_LIFF_ID`, `LINE_MESSAGING_CHANNEL_SECRET`,
   `LINE_MESSAGING_CHANNEL_ACCESS_TOKEN`); the Worker reads a secret and a plain
   variable the same way:

   ```sh
   npx wrangler secret put <NAME> --config <private-overlay.jsonc> --env staging-next
   ```

   The release floor records a digest of the Worker's variables and secret names.
   After this step the next backup is refused with `release_backup_worker_changed`
   and the next release with `release_entry_predecessor_changed` until the release
   owner reconciles that digest; see
   [the release runbook](../../deploy/shared-release/README.md). This is read from
   the release code and has not been exercised for LINE.
2. Record `FREEDOM_LINE_ENABLED` as `"true"` for the environment in
   [`flag-decisions.json`](../../deploy/shared-release/flag-decisions.json) through a
   reviewed pull request, then release that exact `main` commit: `staging-next`
   first, `next` after it passes.

Run the first-device checklist below on `staging-next` before `next`.

## First-device checklist

- Test both supported environments in a real LINE webview, including first authorization,
  returning member, unlinked member, TOTP/backup code, revoked link and five navigation places.
- Confirm `liff.init()` finishes before navigation; inspect the LIFF primary/secondary
  redirect and `liff.state` deep link. Unknown destinations must land at home.
- Inspect network and CSP violations: `/liff` and `/liff/` alone permit script
  `https://static.line-scdn.net` and connections to `https://api.line.me` and
  `https://liffsdk.line-scdn.net`. The **complete SDK origin list is unverified**.
  Record actual required origins and review changes before enabling more origins.
- Verify portal navigation leaves `/liff` by full document navigation and restores the
  original strict policy, including no CDN script permission on `/` or account settings.
- Verify signed webhook delivery/retry, the two-second response budget and no duplicate
  OA Manager reply. Ensure no token/subject/secret appears in logs or browser storage.
- Test linking with the existing real platform password; unlink from 我的 → settings →
  account security. Retained subjects can never be claimed by another member.

## Rich menu

Labels follow `PORTAL_PLACES`: 動態、探索、公會、自動化、我的, then 分享.
The share destination `#home?line-share=1` opens the existing ShareBox composer after the
ordinary portal launcher mounts, only when LINE is enabled. `shares/<uuid>` is also an allowed entry destination.

```sh
node --import tsx scripts/render-line-rich-menu.ts
LINE_LIFF_ID='<liff-id>' node scripts/line-rich-menu.mjs
# Review the plan; install the access token through the operator environment (never paste it into a log).
node scripts/line-rich-menu.mjs --apply
node scripts/line-rich-menu.mjs --apply --replace
```

HTML and PNG are under `modules/line-channel/assets/`. The HTML carries no image data: the renderer
puts the portal's original brand mark (`apps/portal-web/public/brand/freedom-workshop-compact-transparent.png`)
into the first cell and checks all six labels and tap centers. Rendering requires Playwright
Chromium and system Noto Sans CJK TC, verifies 2500×1686 and ≤1 MB. Without the font,
keep the HTML and do not generate a fallback PNG. Provisioning defaults to plan,
then `--apply` validates → creates → uploads → sets default. `--replace` subsequently
lists/deletes only prior API menus named 自由工坊入口, preserving unrelated menus and
OA Manager menus. A partial apply can leave an unattached new menu; inspect it in LINE
before rerunning. On HTTP failure the CLI prints the step, status and LINE's JSON
`message` when available. It redacts the access token and omits request headers and other response fields.

## Turn off

Set `FREEDOM_LINE_ENABLED=false` or remove either required public setting on every host.
All LINE APIs close and the LIFF page shows an inactive state; existing password/Google
sessions and the ordinary portal remain usable. Disable webhook delivery and remove
or replace the default rich menu manually in LINE. Retain migration 219 and identities;
do not roll back to a host that reads LINE rows as Google rows. Reply failures are
best-effort fixed log strings; verify failures return sanitized 503 responses.

The webhook answers only a one-to-one chat (`source.type` `user`) with the LIFF entry link;
a group or a room is never answered. The entry's sign-in form also links to the ordinary
portal for a visitor who has no account yet.

Out of scope: push notifications, per-user rich menus, external-browser LINE Login,
shareTargetPicker, and account creation from LINE.

## Operator notifications

Only a trusted account operator with the correct Messaging API access token can use
this local command. It has no HTTP route, timer or automatic trigger. Keep it off
until the channel has been verified. Never infer permission to send from a LIFF
login. Use a separate, explicitly consented list, recheck withdrawals before
sending, and keep the campaign file outside the checkout with mode 0600.

Create a JSON object containing a fresh UUID v4 `id`, the expected LINE `botId`,
`mode` (`push` for one person or `broadcast` for 2–500 listed recipients),
a `recipients` array of distinct provider user IDs, `text` (1–5000 characters),
`consentConfirmed: true`, and integer `maxRecipients` and `monthlyCap`.
Broadcast uses LINE multicast to bound the audience. It never targets every
follower implicitly. Check [LINE's quota and consumption](https://developers.line.biz/en/reference/messaging-api/)
in the plan. Concurrent sends by other operators and delayed provider counts can
affect the remaining budget. Set the provider spending limit independently.

With the environment-specific channel settings file and the campaign file stored
privately, run from the checkout with Node 24 and dependencies installed.

```sh
node --env-file="$HOME/.local/state/freedom-line/next.env" modules/line-channel/notify.ts "$HOME/.local/state/freedom-line/campaign.json"
# Review the private file and counts. Only to send, append --confirm and the approval code.
```

The approval binds the content, account, audience and caps. The command checks
quota again and writes a private receipt in `~/.local/state/freedom-line/audit`
before sending. It refuses a reused ID on that host. Keep one operator host and
retain the receipts. They contain counts, campaign ID, time, digest and outcome
without message text or user IDs. Accepted means the API accepted the request.
For pending or unconfirmed results, inspect the provider before any new campaign.
