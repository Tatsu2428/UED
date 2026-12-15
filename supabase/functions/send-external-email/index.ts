import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": Deno.env.get("APP_ORIGIN") ?? "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json" },
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const resendKey = Deno.env.get("RESEND_API_KEY");
  const fromAddress = Deno.env.get("RESEND_FROM");
  if (!supabaseUrl || !anonKey || !serviceKey || !resendKey || !fromAddress) {
    return json({ error: "外部送信のサーバー設定が未完了です。管理者がメール事業者とSupabaseの設定を完了してください。" }, 503);
  }

  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "ログインが必要です。" }, 401);
  const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } });
  const { data: authData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !authData.user) return json({ error: "ログイン状態を確認できません。" }, 401);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const ownerId = authData.user.id;
  const { data: profile } = await admin.from("profiles").select("id,disabled").eq("id", ownerId).maybeSingle();
  if (!profile || profile.disabled) return json({ error: "このアカウントでは送信できません。" }, 403);

  let payload: { to?: string; subject?: string; text?: string };
  try { payload = await req.json(); } catch { return json({ error: "送信データが正しくありません。" }, 400); }
  const to = String(payload.to ?? "").trim().toLowerCase();
  const subject = String(payload.subject ?? "").trim();
  const textBody = String(payload.text ?? "").trim();
  const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
  if (!emailPattern.test(to) || to.length > 254) return json({ error: "宛先メールアドレスを確認してください。" }, 400);
  if (!subject || subject.length > 180 || !textBody || textBody.length > 20000) {
    return json({ error: "件名（180文字以内）と本文（20,000文字以内）を入力してください。" }, 400);
  }

  const { data: mailbox } = await admin.from("external_mailboxes")
    .select("email_address,verified_at,enabled").eq("owner_id", ownerId).eq("enabled", true).maybeSingle();
  if (!mailbox?.verified_at) return json({ error: "このアカウントに外部メール受信箱が割り当てられていません。先に受信箱を設定してください。" }, 409);

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count } = await admin.from("external_emails").select("id", { count: "exact", head: true })
    .eq("owner_id", ownerId).eq("direction", "outbound").gte("created_at", since);
  if ((count ?? 0) >= 20) return json({ error: "安全対策のため、1日あたりの送信上限（20通）に達しました。" }, 429);

  const { data: row, error: insertError } = await admin.from("external_emails").insert({
    owner_id: ownerId, direction: "outbound", from_address: mailbox.email_address,
    to_address: to, subject, body_text: textBody, status: "sending",
  }).select("id").single();
  if (insertError || !row) return json({ error: "送信履歴を保存できませんでした。" }, 500);

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: fromAddress, to: [to], reply_to: mailbox.email_address, subject, text: textBody }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      await admin.from("external_emails").update({ status: "failed", error_message: String(result.message ?? result.name ?? "Provider rejected the message").slice(0, 500) }).eq("id", row.id);
      return json({ error: "メール事業者が送信を受け付けませんでした。送信元ドメイン認証・無料枠・宛先制限を確認してください。", provider: result }, 502);
    }
    await admin.from("external_emails").update({ status: "accepted", provider_email_id: result.id ?? null, sent_at: new Date().toISOString() }).eq("id", row.id);
    return json({ ok: true, id: row.id, status: "accepted" });
  } catch (_error) {
    await admin.from("external_emails").update({ status: "failed", error_message: "Provider request failed" }).eq("id", row.id);
    return json({ error: "メール事業者との通信に失敗しました。" }, 502);
  }
});
