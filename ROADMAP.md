# kisaku-Mail development status

## Implemented in source
- [x] Responsive desktop/mobile layout
- [x] Supabase Auth and internal UED message folders
- [x] Separate external inbox/sent folders
- [x] Plain-text external compose and reply
- [x] Authenticated outbound Edge Function with provider API adapter
- [x] Signed Resend inbound webhook verification
- [x] Provider-side retrieval of inbound message body
- [x] External mailbox mapping and RLS
- [x] Duplicate inbound event protection
- [x] Basic per-user outbound rate limit

## Requires external setup before it works live
- [ ] Create Supabase project and apply schema
- [ ] Deploy Edge Functions and set server-side secrets
- [ ] Create/authorize provider account under its current terms
- [ ] Enable provider receiving and register webhook
- [ ] Provision mailbox address for each UED account
- [ ] Configure a verified sender domain for unrestricted outbound mail
- [ ] Test delivery and inbound authentication emails end-to-end

## Future hardening
- [ ] Attachment ingestion with malware scanning and private storage
- [ ] Delivery, bounce, complaint, and suppression event tracking
- [ ] Per-user star state rather than shared flags for internal messages
- [ ] Abuse monitoring, stronger rate limiting, and audit logs
- [ ] Automated backups and restore drills
- [ ] Independent RLS and Edge Function security review
- [ ] Accessible keyboard navigation and deeper mobile testing

- [ ] Select and register the custom email domain (adult account holder if required)
- [ ] Add provider DNS records (MX, SPF, DKIM, DMARC) and verify the domain
- [ ] Assign each user an address at the verified domain
