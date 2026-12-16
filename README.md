# kisaku-Mail — 独自ドメイン対応メールサービス

kisaku-Mail is a responsive web mail application with two separate channels:

- **Internal kisaku-Mail messages**: messages between approved UED members.
- **External email adapter**: inbound mail through a Resend receiving address and outbound mail through the Resend API.

The project is designed to keep the browser free of provider secrets. External mail is handled by Supabase Edge Functions and stored in Supabase Postgres with Row Level Security.

## Important limits — read before setup

1. `ued_address` such as `member01` is an internal UED username, **not** an Internet email address.
2. Receiving can be tested with a Resend-managed address in the form `<anything>@<your-id>.resend.app`, if Resend enables Receiving for the account. A provider-managed/shared domain may be rejected by some external services as a registration address. Do not assume Claude or another service will accept it.
3. General outbound delivery requires a sender identity/domain accepted and verified by the provider. Resend's `resend.dev` test sender is restricted and is not a way to send arbitrary messages to everyone. With no owned/verified domain, UED cannot promise unrestricted external sending while also guaranteeing $0 cost.
4. Resend's current free tier advertises up to 3,000 emails/month and 100/day, but account eligibility, receiving availability, recipient restrictions, and features can change. A free quota does not mean arbitrary sender identities or unrestricted delivery.
5. This repository contains the application code and provider adapter. It is **not live** until a Supabase project, provider configuration, webhook, mailbox mapping, and deployment have been completed.
6. Check provider age requirements and terms. If an adult account holder is required, a parent/guardian must own and manage that provider account. Never enter a false birth date or bypass an age check. Do not use a school-managed account without permission.

## Implemented in this build

- Responsive layout for phone, tablet, and desktop.
- Supabase Auth login.
- kisaku-Mail internal inbox, sent, starred, drafts, trash, search, reply, read state, and deletion.
- Separate external inbox and external sent folders.
- External email compose mode (plain text), reply, star, read state, and delete.
- Supabase Edge Function for authenticated outbound requests.
- Resend inbound webhook endpoint with Svix signature and timestamp verification.
- Inbound email retrieval from the provider API and storage in the signed-in owner's mailbox.
- Database RLS for mailbox visibility and email contents; browser users cannot create mailboxes or insert arbitrary external messages.
- Server-side daily send cap (20 per account) and message length limits.
- Provider API keys and Supabase service-role key remain server-side.

## Not yet production-ready

- No live provider account, verified sending domain, or webhook has been connected.
- No unrestricted free outbound sender has been established.
- Attachments are not yet downloaded/stored/rendered in UED.
- No robust HTML email renderer; inbound messages are shown as plain text to reduce script/phishing risk.
- No full delivery/bounce/complaint event dashboard, spam classifier, backup automation, or independent security audit.
- The current outbound function records provider acceptance, not proof that the recipient's mailbox received or displayed the email.

## Architecture

```text
Phone / PC browser
  └─ GitHub Pages (static HTML/CSS/JS)
       └─ Supabase Auth + Postgres (RLS)
            ├─ Internal UED messages
            ├─ external_mailboxes / external_emails
            └─ Edge Functions
                 ├─ send-external-email → Resend Send API
                 └─ resend-inbound-webhook ← Resend email.received webhook
```

## Setup

### 1. Create the Supabase project

- Review Supabase's current age/usage terms and get parent/guardian permission where required.
- Create a project on a suitable plan. Keep it on the free tier; do not enable paid add-ons or billing upgrades.
- In **SQL Editor**, run the complete `supabase/schema.sql` file.
- Turn off public sign-ups. Create/invite only accounts you are authorized to manage.
- Add at least two test profiles if testing internal messages. Example:

```sql
insert into public.profiles (id, ued_address, display_name, role)
values ('AUTH_USER_UUID', 'admin01', 'UED Admin', 'admin');
```

Use `member` for ordinary users. `ued_address` must be 3–32 lowercase letters, numbers, dots, underscores, or hyphens.

### 2. Configure the browser app

In `app.js`, set only the Supabase Project URL and publishable/anon key:

```js
const SUPABASE_URL = "https://YOUR_PROJECT.supabase.co";
const SUPABASE_ANON_KEY = "YOUR_PUBLISHABLE_OR_ANON_KEY";
```

Never paste `service_role`, a Resend API key, or a webhook signing secret into `app.js`, HTML, GitHub Pages, or any other browser-visible file.

### 3. Configure Resend receiving

- The provider account owner must check current eligibility, age terms, and free-plan limits.
- In Resend, open the Receiving section and copy the provider-managed receiving domain/address shown for the account (if offered).
- Add a webhook endpoint pointing to:

`https://YOUR_PROJECT.supabase.co/functions/v1/resend-inbound-webhook`

- Subscribe to `email.received`.
- Copy the webhook signing secret (`whsec_...`). The function verifies `svix-id`, `svix-timestamp`, and `svix-signature` before processing the raw request body.
- Resend's webhook contains an email ID; the Edge Function retrieves the full received email using the provider API.

### 4. Add a mailbox mapping

After an administrator has created a Supabase Auth user and knows that user's UUID, insert the provider-managed address into `external_mailboxes`. Replace the placeholders with the exact address shown in the provider dashboard:

```sql
insert into public.external_mailboxes (owner_id, email_address, provider, verified_at, enabled)
values (
  'AUTH_USER_UUID',
  'member01@YOUR_RECEIVING_ID.resend.app',
  'resend',
  now(),
  true
);
```

The address must be lower-case. The user can view their assigned address in the UED sidebar. Only the service role/admin provisioning path can create or change mailbox mappings; ordinary browser users cannot assign themselves addresses.

### 5. Configure outbound sending

For general external sending, Resend must allow the configured sender identity. A verified sending domain is normally required. Set `RESEND_FROM` to an address on a domain verified in the provider dashboard, for example `UED <mail@example.com>`.

If no owned/verified domain is available, do not pretend the provider-managed inbound address is automatically a valid outbound sender. Resend's test sender is recipient-restricted; it cannot be used for unrestricted public email delivery.

### 6. Deploy Edge Functions

The function source is in:

- `supabase/functions/send-external-email/index.ts`
- `supabase/functions/resend-inbound-webhook/index.ts`

Deploy both functions to the Supabase project. The included `supabase/config.toml` sets JWT verification off only for the inbound webhook; that endpoint verifies the Resend/Svix signature itself. Keep JWT verification enabled for `send-external-email`.

Set these Edge Function secrets in Supabase:

```text
RESEND_API_KEY=re_...
RESEND_FROM=UED <mail@your-verified-domain.example>
RESEND_WEBHOOK_SECRET=whsec_...
APP_ORIGIN=https://YOUR_GITHUB_USERNAME.github.io
```

Supabase provides `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions. If your project environment does not expose them automatically, configure them as server-side secrets. Never expose the service-role key in the browser.

For dashboard deployment, use **Edge Functions → Deploy a new function** and paste each function's source into its corresponding function. Set the inbound webhook's JWT verification to off only after confirming the Svix verification code is deployed. Alternatively, deploy with the Supabase CLI from an authorized development environment; this project does not require Node.js in the browser.

### 7. Publish the frontend

Publish the repository folder through GitHub Pages. The default `username.github.io` address is free. Configure the exact GitHub Pages origin in the `APP_ORIGIN` secret. If the site URL changes, update the secret.

## Testing checklist

- [ ] Two internal users can message each other; one cannot read another user's private messages.
- [ ] External inbox address is assigned by an administrator and appears in the sidebar.
- [ ] A test inbound message triggers the webhook and appears only in the assigned owner's external inbox.
- [ ] Invalid/missing webhook signatures are rejected.
- [ ] Duplicate inbound webhook events do not create duplicate rows.
- [ ] External send requires a signed-in active user and assigned mailbox.
- [ ] External send fails safely when provider credentials/domain are missing or the provider rejects the recipient.
- [ ] A normal user cannot insert external mail rows, change sender/recipient, or create a mailbox mapping.
- [ ] Test on current desktop and mobile browsers.
- [ ] Review logs for accidental exposure of email contents, tokens, or API keys.

## Privacy and safety

- Treat verification emails and one-time codes as private. Do not share them or forward them to unknown people.
- UED displays inbound mail as text only. Do not add automatic remote-image loading or execute email HTML.
- Avoid storing sensitive personal documents or passwords in UED.
- Use strong unique passwords, enable account protections, and periodically review access.
- The UED operator can access stored email content. Only connect a mailbox if the operator and hosting arrangements are trusted.


## Custom domain for kisaku-Mail

The final email domain has not yet been selected. Do not create a `CNAME` file or change DNS records until the domain owner has registered a domain and confirmed its exact spelling. After that, configure the domain's DNS records with the mail provider (MX and any required SPF, DKIM, and DMARC records), verify the sending domain in the provider dashboard, and add the exact website hostname to GitHub Pages only if a custom website URL is also desired. The website domain and email domain may be different. A domain purchase and provider account must be managed by an adult account holder if required by the provider's age or payment terms.
