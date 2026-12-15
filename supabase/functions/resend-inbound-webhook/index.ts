import { createClient } from "npm:@supabase/supabase-js@2";

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
async function verifySvix(rawBody: string, headers: Headers, secret: string): Promise<boolean> {
  const id = headers.get("svix-id");
  const timestamp = headers.get("svix-timestamp");
  const signatures = headers.get("svix-signature");
  if (!id || !timestamp || !signatures) return false;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || Math.abs(Date.now() / 1000 - seconds) > 300) return false;
  const encodedSecret = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  const key = await crypto.subtle.importKey("raw", decodeBase64(encodedSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = new TextEncoder().encode(`${id}.${timestamp}.${rawBody}`);
  const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, signed));
  return signatures.split(" ").some((part) => {
    const [version, signature] = part.split(",", 2);
    if (version !== "v1" || !signature) return false;
    try { return constantTimeEqual(expected, decodeBase64(signature)); } catch { return false; }
  });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const webhookSecret = Deno.env.get("RESEND_WEBHOOK_SECRET");
  const resendKey = Deno.env.get("RESEND_API_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!webhookSecret || !resendKey || !supabaseUrl || !serviceKey) return new Response("Server not configured", { status: 503 });

  const rawBody = await req.text();
  if (!await verifySvix(rawBody, req.headers, webhookSecret)) return new Response("Invalid signature", { status: 401 });
  let event: any;
  try { event = JSON.parse(rawBody); } catch { return new Response("Invalid JSON", { status: 400 }); }
  if (event.type !== "email.received" || !event.data?.email_id) return Response.json({ received: true, ignored: true });

  const data = event.data;
  const toAddresses: string[] = Array.isArray(data.to) ? data.to : [data.to].filter(Boolean);
  if (!toAddresses.length) return Response.json({ received: true, stored: 0 });

  // Resend's inbound webhook provides an email_id; retrieve the full body server-side.
  const receivedResponse = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(data.email_id)}`, {
    headers: { Authorization: `Bearer ${resendKey}` },
  });
  if (!receivedResponse.ok) return new Response("Could not retrieve received email", { status: 502 });
  const received = await receivedResponse.json();
  const bodyText = String(received.text ?? data.text ?? "").slice(0, 50000);
  const subject = String(received.subject ?? data.subject ?? "(件名なし)").slice(0, 180);
  const rawFrom = String(received.from ?? data.from ?? "").slice(0, 500);
  const fromMatch = rawFrom.match(/<([^<>\s]+@[^<>\s]+)>/);
  const fromAddress = (fromMatch?.[1] ?? rawFrom.trim()).slice(0, 254);
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  let stored = 0;
  for (const rawTo of toAddresses) {
    const to = String(rawTo).trim().toLowerCase();
    const { data: mailbox } = await admin.from("external_mailboxes").select("owner_id,email_address")
      .eq("email_address", to).eq("enabled", true).not("verified_at", "is", null).maybeSingle();
    if (!mailbox) continue;
    const { error } = await admin.from("external_emails").upsert({
      owner_id: mailbox.owner_id, direction: "inbound", from_address: fromAddress,
      to_address: to, subject, body_text: bodyText,
      provider_message_id: String(received.message_id ?? data.message_id ?? "").slice(0, 998) || null,
      provider_email_id: String(data.email_id), status: "received", received_at: received.created_at ?? data.created_at ?? new Date().toISOString(),
    }, { onConflict: "provider_email_id,owner_id", ignoreDuplicates: true });
    if (!error) stored++;
  }
  return Response.json({ received: true, stored });
});
