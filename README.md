# kisaku-Mail — アプリ内メッセージサービス

kisaku-Mail is a private messaging application. Users can send messages only to other registered kisaku-Mail accounts. It does not issue Internet email addresses and does not send or receive Gmail, Outlook, or other external email.

## Features
- Supabase Auth login (administrator-provisioned accounts)
- Internal kisaku-Mail user IDs (not email addresses)
- Supports any number of registered users; there is no two-user limit
- Send messages to any active member by their unique kisaku-Mail ID
- Inbox, sent, starred, drafts, and trash
- Reply, search, read status, and soft delete
- Row Level Security for user-specific messages
- Responsive desktop and mobile layout

## Setup
1. Open the existing Supabase project.
2. Run `supabase/schema.sql` in the Supabase SQL Editor.
3. Keep public sign-up disabled and create accounts through Supabase Auth as an administrator.
4. Create a matching `profiles` row for each Auth user with a unique `ued_address` and display name.
5. Put the Supabase Project URL and Publishable key in `app.js`. Never put the service-role key in browser code.
6. Enable GitHub Pages for this repository.

## Important
- A kisaku-Mail ID such as `member01` works only inside this application. It is not an Internet email address.
- The login email is used only by Supabase Auth; it is not the user's kisaku-Mail ID.
- Public self-registration is disabled by design; an administrator provisions accounts.
- External email provider functions and tables may remain from an earlier prototype, but they are not part of this app-only configuration. Do not deploy or configure them.

## Security
Keep Row Level Security enabled. Never expose service-role keys, provider API keys, or administrator credentials in browser code.