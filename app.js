import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

// Browser-safe settings only. Never place a service_role key or mail-provider API key here.
const SUPABASE_URL = "YOUR_SUPABASE_PROJECT_URL";
const SUPABASE_ANON_KEY = "YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY";
const configured = !SUPABASE_URL.startsWith("YOUR_") && !SUPABASE_ANON_KEY.startsWith("YOUR_");
const supabase = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

const $ = (id) => document.getElementById(id);
const state = { user:null, profile:null, externalMailbox:null, folder:"inbox", messages:[], selected:null, query:"" };
const folderNames = {inbox:"受信トレイ",sent:"送信済み",starred:"スター付き",drafts:"下書き",trash:"ゴミ箱","external-inbox":"外部メール受信","external-sent":"外部メール送信済み"};

function showMessage(el, text, ok=false){ el.textContent=text; el.classList.toggle("ok",ok); }
function escapeHtml(s=""){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function dateLabel(v){return new Intl.DateTimeFormat("ja-JP",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}).format(new Date(v));}
function setView(loggedIn){$("auth-view").classList.toggle("hidden",loggedIn);$("app-view").classList.toggle("hidden",!loggedIn);$("signout").classList.toggle("hidden",!loggedIn);}
function isExternalFolder(){return state.folder.startsWith("external-");}
function recipientLabel(m){
  if(isExternalFolder()) return state.folder==="external-sent" ? m.to_address : m.from_address;
  return state.folder==="sent" ? (m.recipient?.ued_address||"宛先") : (m.sender?.ued_address||"差出人");
}

async function loadProfile(){
  const {data,error}=await supabase.from("profiles").select("id,display_name,ued_address,role,disabled").eq("id",state.user.id).single();
  if(error) throw error;
  if(data.disabled) { await supabase.auth.signOut(); throw new Error("このアカウントは停止されています。管理者に確認してください。"); }
  state.profile=data;
  $("account-label").textContent=data.display_name||data.ued_address;
  $("ued-address").textContent=data.ued_address;
  const {data:mailbox}=await supabase.from("external_mailboxes").select("email_address,verified_at,enabled").eq("owner_id",state.user.id).maybeSingle();
  state.externalMailbox=mailbox?.enabled&&mailbox?.verified_at?mailbox:null;
  $("external-address").textContent=state.externalMailbox?.email_address||"未設定（管理者の設定が必要）";
}

async function loadMessages(){
  $("list-status").textContent="読み込み中…";
  let q;
  if(isExternalFolder()){
    const direction=state.folder==="external-inbox"?"inbound":"outbound";
    q=supabase.from("external_emails").select("id,direction,from_address,to_address,subject,body_text,status,is_starred,read_at,created_at,sent_at,received_at,error_message")
      .eq("owner_id",state.user.id).eq("direction",direction).eq("deleted_by_owner",false).order("created_at",{ascending:false}).limit(100);
  } else {
    q=supabase.from("messages").select("id,sender_id,recipient_id,subject,body,created_at,read_at,is_starred,is_draft,deleted_by_sender,deleted_by_recipient,sender:profiles!messages_sender_id_fkey(ued_address,display_name),recipient:profiles!messages_recipient_id_fkey(ued_address,display_name)").order("created_at",{ascending:false}).limit(100);
    if(state.folder==="inbox") q=q.eq("recipient_id",state.user.id).eq("deleted_by_recipient",false).eq("is_draft",false);
    if(state.folder==="sent") q=q.eq("sender_id",state.user.id).eq("deleted_by_sender",false).eq("is_draft",false);
    if(state.folder==="starred") q=q.eq("is_starred",true).or(`sender_id.eq.${state.user.id},recipient_id.eq.${state.user.id}`);
    if(state.folder==="drafts") q=q.eq("sender_id",state.user.id).eq("is_draft",true);
    if(state.folder==="trash") q=q.or(`and(sender_id.eq.${state.user.id},deleted_by_sender.eq.true),and(recipient_id.eq.${state.user.id},deleted_by_recipient.eq.true)`);
  }
  const {data,error}=await q;
  if(error){$("list-status").textContent="読み込みに失敗しました: "+error.message;return;}
  state.messages=data||[];
  renderList();
}
function renderList(){
  const query=state.query.toLocaleLowerCase();
  const items=state.messages.filter(m=>!query||`${m.subject} ${isExternalFolder()?m.body_text: m.body} ${recipientLabel(m)}`.toLocaleLowerCase().includes(query));
  $("folder-title").textContent=folderNames[state.folder];
  $("list-status").textContent=items.length?`${items.length} 件`:"メッセージはありません";
  $("message-list").innerHTML=items.map(m=>{
    const unread=isExternalFolder()?state.folder==="external-inbox"&&!m.read_at:state.folder==="inbox"&&!m.read_at;
    const preview=isExternalFolder()?m.body_text:m.body;
    const status=isExternalFolder()&&state.folder==="external-sent"?`<span class="status-pill">${m.status==="accepted"?"受付済み":m.status==="failed"?"送信失敗":m.status==="sending"?"送信中":"—"}</span>`:"";
    return `<article class="mail-row ${unread?"unread":""} ${state.selected===m.id?"selected":""}" data-id="${escapeHtml(m.id)}">
      <div class="mail-meta"><span>${escapeHtml(recipientLabel(m))}${status}</span><span>${dateLabel(m.created_at)}</span></div>
      <div class="mail-subject">${m.is_starred?"★ ":""}${escapeHtml(m.subject||"(件名なし)")}</div>
      <div class="mail-preview">${escapeHtml(preview||"")}</div>
    </article>`;
  }).join("");
  document.querySelectorAll(".mail-row").forEach(el=>el.addEventListener("click",()=>openMessage(el.dataset.id)));
  $("inbox-count").textContent="";
}

async function openMessage(id){
  const m=state.messages.find(x=>x.id===id); if(!m)return;
  state.selected=id;
  if(isExternalFolder()){
    if(state.folder==="external-inbox"&&!m.read_at){const now=new Date().toISOString();const {error}=await supabase.from("external_emails").update({read_at:now}).eq("id",id);if(!error)m.read_at=now;}
    renderList();
    const from=state.folder==="external-inbox"?m.from_address:m.from_address;
    const to=m.to_address;
    $("reader").innerHTML=`<div class="reader-head"><div class="eyebrow">EXTERNAL EMAIL</div><h2>${escapeHtml(m.subject||"(件名なし)")}</h2><div class="reader-meta">差出人：${escapeHtml(from)}<br>宛先：${escapeHtml(to)}<br>${dateLabel(m.created_at)}<br>状態：${escapeHtml(m.status||"")}</div></div>
      <div class="reader-body">${escapeHtml(m.body_text||"(本文なし)")}</div>
      ${m.error_message?`<p class="message">${escapeHtml(m.error_message)}</p>`:""}
      <div class="reader-actions"><button class="small-button" id="star-toggle">${m.is_starred?"★ スター解除":"☆ スター"}</button><button class="small-button" id="reply-button">返信</button><button class="small-button" id="delete-button">ゴミ箱へ</button></div>`;
    $("star-toggle").onclick=async()=>{const {error}=await supabase.from("external_emails").update({is_starred:!m.is_starred}).eq("id",id);if(error)alert(error.message);else{m.is_starred=!m.is_starred;renderList();openMessage(id);}};
    $("reply-button").onclick=()=>openCompose({kind:"external",to:state.folder==="external-inbox"?m.from_address:m.to_address,subject:`Re: ${m.subject||""}`,body:""});
    $("delete-button").onclick=async()=>{const {error}=await supabase.from("external_emails").update({deleted_by_owner:true}).eq("id",id);if(error)alert(error.message);else{state.selected=null;$("reader").innerHTML=emptyReader();await loadMessages();}};
    return;
  }
  if(state.folder==="inbox"&&!m.read_at){const {error}=await supabase.from("messages").update({read_at:new Date().toISOString()}).eq("id",id);if(!error)m.read_at=new Date().toISOString();}
  renderList();
  $("reader").innerHTML=`<div class="reader-head"><div class="eyebrow">KISAKU-MAIL MESSAGE</div><h2>${escapeHtml(m.subject||"(件名なし)")}</h2><div class="reader-meta">差出人：${escapeHtml(m.sender?.display_name||m.sender?.ued_address||"")}<br>宛先：${escapeHtml(m.recipient?.display_name||m.recipient?.ued_address||"")}<br>${dateLabel(m.created_at)}</div></div>
  <div class="reader-body">${escapeHtml(m.body||"")}</div>
  <div class="reader-actions"><button class="small-button" id="star-toggle">${m.is_starred?"★ スター解除":"☆ スター"}</button><button class="small-button" id="reply-button">返信</button><button class="small-button" id="delete-button">ゴミ箱へ</button></div>`;
  $("star-toggle").onclick=async()=>{const {error}=await supabase.from("messages").update({is_starred:!m.is_starred}).eq("id",id);if(error)alert(error.message);else{m.is_starred=!m.is_starred;renderList();openMessage(id);}};
  $("reply-button").onclick=()=>openCompose({kind:"internal",to:m.sender?.ued_address,subject:`Re: ${m.subject||""}`,body:`\n\n--- 元のメッセージ ---\n${m.body||""}`});
  $("delete-button").onclick=async()=>{const field=m.sender_id===state.user.id?"deleted_by_sender":"deleted_by_recipient";const {error}=await supabase.from("messages").update({[field]:true}).eq("id",id);if(error)alert(error.message);else{state.selected=null;$("reader").innerHTML=emptyReader();await loadMessages();}};
}
function emptyReader(){return `<div class="empty-reader"><div class="empty-icon">✉</div><h3>メッセージを選択</h3><p>一覧からメッセージを選ぶと、ここに内容が表示されます。</p></div>`;}
function updateComposeKind(){
  const external=$("compose-kind").value==="external";
  $("compose-to-label").firstChild.textContent=external?"宛先（外部メールアドレス）":"宛先（ユーザーID）";
  $("compose-to").placeholder=external?"name@example.com":"例：member_01";
  $("compose-to").type=external?"email":"text";
  $("compose-send").textContent=external?"外部へ送信":"送信";
  $("save-draft").disabled=external;
}
function openCompose(seed={}){
  $("compose-kind").value=seed.kind||"internal";
  $("compose-to").value=seed.to||"";
  $("compose-subject").value=seed.subject||"";
  $("compose-body").value=seed.body||"";
  updateComposeKind();showMessage($("compose-status"),"");$("compose-dialog").showModal();
}
async function recipientId(address){
  const {data,error}=await supabase.rpc("ued_find_recipient",{address:address.trim().toLowerCase()});
  if(error)throw error;
  if(!data)throw new Error("そのユーザーIDは見つかりません。ユーザー名を確認してください。");
  return data;
}
async function saveMessage(asDraft){
  const kind=$("compose-kind").value;
  const address=$("compose-to").value.trim().toLowerCase();
  const subject=$("compose-subject").value.trim();
  const body=$("compose-body").value.trim();
  if(!asDraft&&(!address||!subject||!body))throw new Error("宛先・件名・本文を入力してください。");
  if(kind==="external"){
    if(asDraft)throw new Error("外部メールの下書き保存は未対応です。UEDメッセージの下書きを利用してください。");
    if(!state.externalMailbox)throw new Error("外部メール受信箱が未設定です。管理者の設定が必要です。");
    const {data,error}=await supabase.functions.invoke("send-external-email",{body:{to:address,subject,text:body}});
    if(error)throw new Error(data?.error||error.message||"外部メールを送信できませんでした。");
    if(data?.error)throw new Error(data.error);
    showMessage($("compose-status"),"メール事業者が送信を受け付けました。相手への到着完了を意味するものではありません。",true);
    $("compose-dialog").close();if(state.folder==="external-sent")await loadMessages();return;
  }
  let recipient_id=null;
  if(address)recipient_id=await recipientId(address);
  if(!asDraft&&!recipient_id)throw new Error("宛先のユーザーIDを確認できません。");
  const payload={sender_id:state.user.id,recipient_id,subject,body,is_draft:asDraft};
  const {error}=await supabase.from("messages").insert(payload);
  if(error)throw error;
  showMessage($("compose-status"),asDraft?"下書きを保存しました。":"kisaku-Mailユーザーに送信しました。",true);
  if(!asDraft){$("compose-dialog").close();if(state.folder==="sent")await loadMessages();}
  else if(state.folder==="drafts")await loadMessages();
}

$("login-form").addEventListener("submit",async e=>{
  e.preventDefault();
  if(!configured){showMessage($("auth-message"),"SupabaseのURLと公開用キーを app.js に設定してください。");return;}
  showMessage($("auth-message"),"ログイン中…");
  const {data,error}=await supabase.auth.signInWithPassword({email:$("login-email").value.trim(),password:$("login-password").value});
  if(error){showMessage($("auth-message"),"ログインできません: "+error.message);return;}
  state.user=data.user;
  try{await loadProfile();setView(true);await loadMessages();$("reader").innerHTML=emptyReader();}
  catch(err){showMessage($("auth-message"),err.message);setView(false);}
});
$("signout").onclick=async()=>{await supabase.auth.signOut();state.user=null;state.profile=null;state.externalMailbox=null;setView(false);};
$("compose-open").onclick=()=>openCompose();
$("compose-close").onclick=()=>$("compose-dialog").close();
$("compose-kind").addEventListener("change",updateComposeKind);
$("compose-form").addEventListener("submit",async e=>{e.preventDefault();try{await saveMessage(false);}catch(err){showMessage($("compose-status"),err.message);}});
$("save-draft").onclick=async()=>{try{await saveMessage(true);}catch(err){showMessage($("compose-status"),err.message);}};
document.querySelectorAll(".nav-item").forEach(el=>el.addEventListener("click",async()=>{document.querySelectorAll(".nav-item").forEach(x=>x.classList.remove("active"));el.classList.add("active");state.folder=el.dataset.folder;state.selected=null;$("reader").innerHTML=emptyReader();await loadMessages();}));
$("search").addEventListener("input",e=>{state.query=e.target.value;renderList();});

if(!configured){showMessage($("auth-message"),"初期設定が必要です。READMEの手順に沿ってSupabaseを接続してください。");}
else{
  const {data:{session}}=await supabase.auth.getSession();
  if(session){state.user=session.user;try{await loadProfile();setView(true);await loadMessages();}catch(e){showMessage($("auth-message"),e.message);}}
  supabase.auth.onAuthStateChange(async(_event,session)=>{if(!session){setView(false);state.user=null;state.externalMailbox=null;}});
}
