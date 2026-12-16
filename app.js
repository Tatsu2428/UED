import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

// Browser-safe settings only. Never place a service_role key or mail-provider API key here.
const SUPABASE_URL = "YOUR_SUPABASE_PROJECT_URL";
const SUPABASE_ANON_KEY = "YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY";
const configured = !SUPABASE_URL.startsWith("YOUR_") && !SUPABASE_ANON_KEY.startsWith("YOUR_");
const supabase = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

const $ = (id) => document.getElementById(id);
const state = { user:null, profile:null, folder:"inbox", messages:[], selected:null, query:"" };
const folderNames = {inbox:"受信トレイ",sent:"送信済み",starred:"スター付き",drafts:"下書き",trash:"ゴミ箱"};

function showMessage(el, text, ok=false){ el.textContent=text; el.classList.toggle("ok",ok); }
function escapeHtml(s=""){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function dateLabel(v){return new Intl.DateTimeFormat("ja-JP",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}).format(new Date(v));}
function setView(loggedIn){$("auth-view").classList.toggle("hidden",loggedIn);$("app-view").classList.toggle("hidden",!loggedIn);$("signout").classList.toggle("hidden",!loggedIn);}
function recipientLabel(m){
  return state.folder==="sent" ? (m.recipient?.ued_address||"宛先") : (m.sender?.ued_address||"差出人");
}

async function loadProfile(){
  const {data,error}=await supabase.from("profiles").select("id,display_name,ued_address,role,disabled").eq("id",state.user.id).single();
  if(error) throw error;
  if(data.disabled) { await supabase.auth.signOut(); throw new Error("このアカウントは停止されています。管理者に確認してください。"); }
  state.profile=data;
  $("account-label").textContent=data.display_name||data.ued_address;
  $("ued-address").textContent=data.ued_address;
}

async function loadMessages(){
  $("list-status").textContent="読み込み中…";
  let q=supabase.from("messages").select("id,sender_id,recipient_id,subject,body,created_at,read_at,is_starred,is_draft,deleted_by_sender,deleted_by_recipient,sender:profiles!messages_sender_id_fkey(ued_address,display_name),recipient:profiles!messages_recipient_id_fkey(ued_address,display_name)").order("created_at",{ascending:false}).limit(100);
  if(state.folder==="inbox") q=q.eq("recipient_id",state.user.id).eq("deleted_by_recipient",false).eq("is_draft",false);
  if(state.folder==="sent") q=q.eq("sender_id",state.user.id).eq("deleted_by_sender",false).eq("is_draft",false);
  if(state.folder==="starred") q=q.eq("is_starred",true).or(`sender_id.eq.${state.user.id},recipient_id.eq.${state.user.id}`);
  if(state.folder==="drafts") q=q.eq("sender_id",state.user.id).eq("is_draft",true);
  if(state.folder==="trash") q=q.or(`and(sender_id.eq.${state.user.id},deleted_by_sender.eq.true),and(recipient_id.eq.${state.user.id},deleted_by_recipient.eq.true)`);
  const {data,error}=await q;
  if(error){$("list-status").textContent="読み込みに失敗しました: "+error.message;return;}
  state.messages=data||[];
  renderList();
}
function renderList(){
  const query=state.query.toLocaleLowerCase();
  const items=state.messages.filter(m=>!query||`${m.subject} ${m.body} ${recipientLabel(m)}`.toLocaleLowerCase().includes(query));
  $("folder-title").textContent=folderNames[state.folder];
  $("list-status").textContent=items.length?`${items.length} 件`:"メッセージはありません";
  $("message-list").innerHTML=items.map(m=>{
    const unread=state.folder==="inbox"&&!m.read_at;
    const preview=m.body;
    const status="";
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
function openCompose(seed={}){
  $("compose-to").value=seed.to||"";
  $("compose-subject").value=seed.subject||"";
  $("compose-body").value=seed.body||"";
  showMessage($("compose-status"),"");$("compose-dialog").showModal();
}
let recipientSearchSequence=0;
async function searchRecipients(term){
  const sequence=++recipientSearchSequence;
  const query=term.trim();
  const list=$("recipient-options");
  list.replaceChildren();
  if(query.length<2)return;
  const [byId,byName]=await Promise.all([
    supabase.from("profiles").select("ued_address,display_name").ilike("ued_address",`%${query}%`).eq("disabled",false).limit(8),
    supabase.from("profiles").select("ued_address,display_name").ilike("display_name",`%${query}%`).eq("disabled",false).limit(8)
  ]);
  if(sequence!==recipientSearchSequence)return;
  if(byId.error||byName.error)return;
  const matches=new Map();
  [...(byId.data||[]),...(byName.data||[])].forEach(user=>{
    if(user.ued_address!==state.profile?.ued_address)matches.set(user.ued_address,user);
  });
  for(const user of matches.values()){
    const option=document.createElement("option");
    option.value=user.ued_address;
    option.label=user.display_name||user.ued_address;
    list.append(option);
  }
}
async function recipientId(address){
  const {data,error}=await supabase.rpc("ued_find_recipient",{address:address.trim().toLowerCase()});
  if(error)throw error;
  if(!data)throw new Error("そのユーザーIDは見つかりません。ユーザー名を確認してください。");
  return data;
}
async function saveMessage(asDraft){
  const address=$("compose-to").value.trim().toLowerCase();
  const subject=$("compose-subject").value.trim();
  const body=$("compose-body").value.trim();
  if(!asDraft&&(!address||!subject||!body))throw new Error("宛先・件名・本文を入力してください。");
  let recipient_id=null;
  if(!asDraft && address)recipient_id=await recipientId(address);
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
$("signout").onclick=async()=>{await supabase.auth.signOut();state.user=null;state.profile=null;setView(false);};
$("compose-open").onclick=()=>openCompose();
$("compose-close").onclick=()=>$("compose-dialog").close();
$("compose-to").addEventListener("input",e=>searchRecipients(e.target.value));
$("compose-form").addEventListener("submit",async e=>{e.preventDefault();try{await saveMessage(false);}catch(err){showMessage($("compose-status"),err.message);}});
$("save-draft").onclick=async()=>{try{await saveMessage(true);}catch(err){showMessage($("compose-status"),err.message);}};
document.querySelectorAll(".nav-item").forEach(el=>el.addEventListener("click",async()=>{document.querySelectorAll(".nav-item").forEach(x=>x.classList.remove("active"));el.classList.add("active");state.folder=el.dataset.folder;state.selected=null;$("reader").innerHTML=emptyReader();await loadMessages();}));
$("search").addEventListener("input",e=>{state.query=e.target.value;renderList();});

if(!configured){showMessage($("auth-message"),"初期設定が必要です。READMEの手順に沿ってSupabaseを接続してください。");}
else{
  const {data:{session}}=await supabase.auth.getSession();
  if(session){state.user=session.user;try{await loadProfile();setView(true);await loadMessages();}catch(e){showMessage($("auth-message"),e.message);}}
  supabase.auth.onAuthStateChange(async(_event,session)=>{if(!session){setView(false);state.user=null;}});
}
