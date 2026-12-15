const $ = s => document.querySelector(s);
const fmt = n => new Intl.NumberFormat("fa-IR").format(Number(n || 0));
const money = n => fmt(n) + " تومان";
let me = null, events = [];
async function api(url, opts={}) {
  const r = await fetch(url, { credentials:"same-origin", ...opts, headers:{ ...(opts.body instanceof FormData ? {} : {"Content-Type":"application/json"}), ...(opts.headers||{}) }});
  const data = r.headers.get("content-type")?.includes("json") ? await r.json() : r;
  if (!r.ok) throw new Error(data.error || "خطا در ارتباط با سرور");
  return data;
}
function toast(msg){const t=$("#toast");t.textContent=msg;t.classList.add("show");setTimeout(()=>t.classList.remove("show"),2600)}
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function toJalali(date){
  if(!date) return "";
  const value=String(date).slice(0,10);
  const d=/^\d{4}-\d{2}-\d{2}$/.test(value)?new Date(value+"T12:00:00"):new Date(date);
  if(Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("fa-IR-u-ca-persian",{year:"numeric",month:"2-digit",day:"2-digit"}).format(d);
}
function showLogin(){ $("#login").classList.remove("hidden");$("#app").classList.add("hidden");$("#logout").classList.add("hidden"); }
function initTheme(){
  let saved="light"; try{saved=localStorage.getItem("paygah-theme")||"light"}catch{}
  applyTheme(saved);
  $("#themeToggle").addEventListener("click",()=>{
    const next=document.documentElement.dataset.theme==="dark"?"light":"dark";
    applyTheme(next); try{localStorage.setItem("paygah-theme",next)}catch{}
  });
}
function applyTheme(theme){
  document.documentElement.dataset.theme=theme;
  const b=$("#themeToggle"); if(b){b.textContent=theme==="dark"?"☀️ تم روشن":"🌙 تم تاریک";b.setAttribute("aria-pressed",theme==="dark"?"true":"false")}
}
async function boot(){
 initTheme();
 try { const x=await api("/api/auth/me"); if(x.user){me=x.user; await showApp()} else showLogin(); } catch {showLogin();}
}
async function showApp(){
 $("#login").classList.add("hidden");$("#app").classList.remove("hidden");$("#logout").classList.remove("hidden");
 $("#hello").textContent="سلام، "+me.name;$("#subtitle").textContent=me.role==="admin"?"به پنل مدیریت مرکزی خوش آمدید.":me.financeManager?"به پنل مدیریت امور مالی خوش آمدید.":"گزارش وضعیت حساب و بدهی‌های شما";
 $("#changeBox").classList.toggle("hidden",!me.mustChangePassword);
 if(me.role==="admin"||me.financeManager){
   $("#adminView").classList.remove("hidden");$("#userView").classList.add("hidden");
   document.querySelectorAll('[data-tab="people-list"],[data-tab="people"],[data-tab="managers"]').forEach(el=>el.classList.toggle("hidden",me.role!=="admin"));
   await loadAdmin();
 }
 else {$("#userView").classList.remove("hidden");$("#adminView").classList.add("hidden");await loadUser();}
 await loadPortal();
}
$("#loginForm").addEventListener("submit",async e=>{e.preventDefault();$("#loginError").textContent="";const f=new FormData(e.target);try{const x=await api("/api/auth/login",{method:"POST",body:JSON.stringify({phone:f.get("phone"),password:f.get("password")})});me=x.user;e.target.reset();await showApp()}catch(err){$("#loginError").textContent=err.message}});
$("#logout").onclick=async()=>{await api("/api/auth/logout",{method:"POST"});me=null;showLogin()};
$("#changeForm").addEventListener("submit",async e=>{e.preventDefault();const p=new FormData(e.target).get("password");try{await api("/api/auth/change-password",{method:"POST",body:JSON.stringify({password:p})});me.mustChangePassword=false;$("#changeBox").classList.add("hidden");toast("رمز عبور با موفقیت تغییر کرد.")}catch(err){$("#changeError").textContent=err.message}});
async function loadUser(){const d=await api("/api/dashboard");$("#userTotal").textContent=fmt(d.total);$("#debtCount").textContent=fmt(d.count)+" مورد";$("#userDebts").innerHTML=d.debts.length?d.debts.map(x=>`<div class="item"><div><strong>${esc(x.title)}</strong><small>${x.event_date?toJalali(x.event_date)+" · ":""}${esc(x.note||"")}</small></div><div class="money">${money(x.remaining)}<small>از ${money(x.amount)} · پرداخت: ${money(x.paid_amount)}</small></div></div>`).join(""):'<div class="item muted">در حال حاضر بدهی ثبت‌شده‌ای ندارید.</div>'}
async function loadAdmin(){
 const d=await api("/api/dashboard");$("#adminTotal").textContent=fmt(d.total);$("#peopleCount").textContent=fmt(d.peopleCount);$("#eventCount").textContent=fmt(d.eventCount);
 $("#topDebtors").innerHTML=d.topDebtors.map((p,i)=>`<div class="item"><div><strong>${i+1}. ${esc(p.full_name)}</strong><small>${esc(p.phone)}</small></div><b class="money">${money(p.total)}</b></div>`).join("")||'<p class="muted">هنوز بدهی ثبت نشده است.</p>';
 const mine=d.myDebts||[];$("#adminPersonalDebts").classList.toggle("hidden",!mine.length);$("#adminMyTotal").textContent=money(d.myTotal||0);
 $("#adminMyDebts").innerHTML=mine.map(x=>`<div class="item"><div><strong>${esc(x.title)}</strong><small>${x.event_date?toJalali(x.event_date)+" · ":""}${esc(x.note||"")}</small></div><div class="money">${money(x.remaining)}<small>از ${money(x.amount)} · پرداخت: ${money(x.paid_amount)}</small></div></div>`).join("");
 await Promise.all([loadDebts(),loadEvents()]);
}
async function loadDebts(){const rows=await api("/api/admin/debts");$("#debtRows").innerHTML=rows.map(d=>`<tr><td>${esc(d.full_name)}</td><td>${esc(d.phone)}</td><td>${esc(d.title)}</td><td>${fmt(d.amount)}</td><td>${fmt(d.paid_amount)}</td><td class="money">${fmt(d.remaining)}</td><td><button class="btn secondary" onclick="payment(${d.id},${d.paid_amount})">ثبت پرداخت</button> <button class="btn ghost" onclick="removeDebt(${d.id})">حذف</button></td></tr>`).join("")||'<tr><td colspan="7">موردی وجود ندارد.</td></tr>'}
async function loadPeople(){
 const rows=await api("/api/admin/people");
 $("#peopleRows").innerHTML=rows.map(p=>`<tr>
   <td>${esc(p.full_name)}</td><td dir="ltr">${esc(p.phone)}</td><td class="money">${money(p.remaining_total)}</td>
   <td><span class="status-pill ${p.active?"":"off"}">${p.active?"فعال":"غیرفعال"}</span></td>
   <td>${p.is_admin?"مدیر":"کاربر"}</td>
   <td><div class="person-row-actions"><button type="button" class="btn secondary" data-edit-person="${p.id}" data-name="${esc(p.full_name)}" data-phone="${esc(p.phone)}">ویرایش</button>${p.active?`<button type="button" class="btn danger-btn" data-delete-person="${p.id}" data-name="${esc(p.full_name)}">حذف</button>`:""}</div></td>
 </tr>`).join("")||'<tr><td colspan="6">هنوز فردی ثبت نشده است.</td></tr>';
 document.querySelectorAll("[data-edit-person]").forEach(b=>b.addEventListener("click",()=>openPersonEdit(b.dataset.editPerson,b.dataset.name,b.dataset.phone)));
 document.querySelectorAll("[data-delete-person]").forEach(b=>b.addEventListener("click",()=>deletePerson(b.dataset.deletePerson,b.dataset.name)));
}
function openPersonEdit(id,name,phone){
 $("#editPersonId").value=id;$("#editPersonName").value=name;$("#editPersonPhone").value=phone;$("#editPersonPassword").value="";
 $("#personEditDialog").showModal();
}
async function deletePerson(id,name){
 if(!confirm(`حساب «${name}» غیرفعال شود؟ سوابق بدهی و پرداخت او برای گزارش‌های مالی حفظ خواهد شد.`))return;
 try{const r=await api(`/api/admin/people/${id}`,{method:"DELETE"});toast(r.message||"حساب غیرفعال شد");await loadPeople();await loadAdmin()}catch(e){toast(e.message)}
}
$("#cancelPersonEdit").addEventListener("click",()=>$("#personEditDialog").close());
$("#personEditForm").addEventListener("submit",async e=>{
 e.preventDefault();const id=$("#editPersonId").value;
 try{
  const result=await api(`/api/admin/people/${id}`,{method:"PUT",body:JSON.stringify({fullName:$("#editPersonName").value,phone:$("#editPersonPhone").value,newPassword:$("#editPersonPassword").value})});
  $("#personEditDialog").close();toast(result.passwordReset?"اطلاعات و رمز جدید ذخیره شد":"اطلاعات فرد ویرایش شد");await loadPeople();await loadAdmin();
 }catch(err){toast(err.message)}
});
$("#refreshPeople").addEventListener("click",()=>loadPeople().catch(e=>toast(e.message)));
async function payment(id,current){const v=prompt("مجموع پرداخت‌شده تا این لحظه (تومان):",current);if(v===null)return;try{const result=await api(`/api/admin/debts/${id}/payment`,{method:"PATCH",body:JSON.stringify({paidAmount:v})});toast(result.deleted?"بدهی تسویه شد و از فهرست بدهکاران حذف شد":"پرداخت ثبت شد");await loadAdmin()}catch(e){toast(e.message)}}
async function removeDebt(id){if(!confirm("این بدهی حذف شود؟"))return;try{await api(`/api/admin/debts/${id}`,{method:"DELETE"});toast("بدهی حذف شد");await loadAdmin()}catch(e){toast(e.message)}}
async function showEventDebtors(id,button){
 const box=$("#event-debtors-"+id);
 if(!box)return;
 if(!box.dataset.loaded){
   box.innerHTML='<p class="muted">در حال دریافت فهرست بدهکاران...</p>';
   try{
     const rows=await api(`/api/admin/events/${id}/debtors`);
     box.innerHTML=rows.length?`<div class="table-wrap"><table><thead><tr><th>نام</th><th>موبایل</th><th>مبلغ</th><th>پرداخت</th><th>مانده</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${esc(x.full_name)}</td><td>${esc(x.phone)}</td><td>${fmt(x.amount)}</td><td>${fmt(x.paid_amount)}</td><td class="money">${fmt(x.remaining)}</td></tr>`).join("")}</tbody></table></div>`:'<p class="muted">برای این برنامه هنوز بدهی ثبت نشده است.</p>';
     box.dataset.loaded="1";
   }catch(e){box.innerHTML=`<p class="error">${esc(e.message)}</p>`}
 }
 const opening=box.classList.contains("hidden");box.classList.toggle("hidden",!opening);button.textContent=opening?"بستن فهرست بدهکاران −":"مشاهده بدهکاران +";
}
async function loadEvents(){
 events=await api("/api/events");
 $("#eventList").innerHTML=events.map(e=>`<div class="item event-item"><div class="event-main"><strong>${esc(e.title)}</strong><small>${toJalali(e.event_date)}</small></div><div class="event-actions"><b>${money(e.default_amount)}</b><button type="button" class="btn secondary" data-event-id="${e.id}">مشاهده بدهکاران +</button></div><div class="event-debtors hidden" id="event-debtors-${e.id}"></div></div>`).join("")||'<p class="muted">برنامه‌ای تعریف نشده است.</p>';
 document.querySelectorAll("[data-event-id]").forEach(b=>b.addEventListener("click",()=>showEventDebtors(b.dataset.eventId,b)));
 $("#eventSelect").innerHTML='<option value="">انتخاب برنامه...</option><option value="legacy" data-amount="">بدهی گذشته — مبلغ دستی</option>'+events.map(e=>`<option value="${e.id}" data-amount="${e.default_amount}">${esc(e.title)} — ${money(e.default_amount)}</option>`).join("");
}
$("#eventForm").addEventListener("submit",async e=>{
 e.preventDefault();const f=new FormData(e.target);const date=f.get("date");
 if(!date){toast("لطفاً تاریخ را از تقویم شمسی انتخاب کنید.");return;}
 try{await api("/api/events",{method:"POST",body:JSON.stringify({title:f.get("title"),date,amount:f.get("amount"),description:f.get("description")})});e.target.reset();$("#eventDateGregorian").value="";$("#eventDate").value="";toast("برنامه ثبت شد");await loadAdmin()}catch(err){toast(err.message)}
});
$("#eventSelect").onchange=()=>{
 const option=$("#eventSelect").selectedOptions[0],field=$("#manualAmountField"),amount=$("#manualDebtAmount");
 const legacy=option?.value==="legacy";
 field.classList.toggle("hidden",!legacy);amount.required=legacy;
 if(legacy){amount.value="";$("#amountHelp").textContent="بدهی گذشته انتخاب شده است؛ مبلغ را دستی وارد کنید.";amount.focus();}
 else{$("#amountHelp").textContent=option?.value?"مبلغ بدهی به‌صورت خودکار از مبلغ تعریف‌شده برای برنامه دریافت می‌شود.":"ابتدا یک برنامه انتخاب کنید؛ مبلغ از مبلغ پیش‌فرض همان برنامه دریافت می‌شود.";amount.value="";}
};
let searchTimer;$("#personSearch").addEventListener("input",()=>{clearTimeout(searchTimer);const term=$("#personSearch").value.trim();$("#personId").value="";if(!term){$("#suggestions").innerHTML="";return}searchTimer=setTimeout(async()=>{try{const people=await api("/api/people/search?q="+encodeURIComponent(term));$("#suggestions").innerHTML=people.map(p=>`<div class="suggestion" data-id="${p.id}" data-name="${esc(p.full_name)}" data-phone="${esc(p.phone)}">${esc(p.full_name)} — ${esc(p.phone)}</div>`).join("")||'<div class="suggestion">فردی پیدا نشد.</div>';document.querySelectorAll(".suggestion[data-id]").forEach(el=>el.onclick=()=>{$("#personId").value=el.dataset.id;$("#personSearch").value=el.dataset.name+" — "+el.dataset.phone;$("#suggestions").innerHTML=""})}catch(e){toast(e.message)}},220)});
$("#debtForm").addEventListener("submit",async e=>{e.preventDefault();const f=new FormData(e.target);if(!f.get("personId"))return toast("ابتدا یک فرد را از پیشنهادها انتخاب کنید.");if(!f.get("eventId"))return toast("نوع بدهی یا برنامه را انتخاب کنید.");const legacy=f.get("eventId")==="legacy";if(legacy&&Number(f.get("amount"))<=0)return toast("مبلغ بدهی گذشته باید بیشتر از صفر باشد.");try{await api("/api/debts",{method:"POST",body:JSON.stringify({personId:f.get("personId"),eventId:f.get("eventId"),amount:legacy?f.get("amount"):null,note:f.get("note")})});toast("بدهی ثبت شد");e.target.reset();$("#personId").value="";$("#manualAmountField").classList.add("hidden");$("#manualDebtAmount").required=false;$("#amountHelp").textContent="ابتدا یک برنامه انتخاب کنید؛ مبلغ از مبلغ پیش‌فرض همان برنامه دریافت می‌شود.";await loadAdmin()}catch(err){toast(err.message)}});
document.querySelectorAll(".tab[data-tab]").forEach(b=>b.onclick=()=>{document.querySelectorAll(".tab").forEach(x=>x.classList.toggle("active",x===b));document.querySelectorAll(".tab-panel").forEach(x=>x.classList.add("hidden"));$("#tab-"+b.dataset.tab).classList.remove("hidden");if(b.dataset.tab==="managers")loadManagers().catch(e=>toast(e.message));if(b.dataset.tab==="people-list")loadPeople().catch(e=>toast(e.message))});
async function loadManagers(){
 const rows=await api("/api/admin/managers");
 $("#managerList").innerHTML=rows.map(m=>`<div class="item manager-item"><div><strong>${esc(m.full_name)}</strong><small>${esc(m.phone)} · ${m.active?"حساب فعال":"حساب غیرفعال"}${Number(m.id)===Number(me.id)?" · حساب فعلی":""}</small></div><div class="manager-actions">${m.active&&Number(m.id)!==Number(me.id)?`<button class="btn danger-btn" type="button" data-manager-id="${m.id}" data-manager-name="${esc(m.full_name)}">حذف دسترسی مدیریت</button>`:`<span class="muted">${Number(m.id)===Number(me.id)?"مدیر فعلی":"حساب غیرفعال"}</span>`}</div></div>`).join("")||'<p class="muted">مدیری ثبت نشده است.</p>';
 document.querySelectorAll("[data-manager-id]").forEach(b=>b.addEventListener("click",()=>removeManager(b.dataset.managerId,b.dataset.managerName)));
}
async function removeManager(id,name){if(!confirm(`دسترسی مدیریتی «${name}» حذف شود؟ حساب کاربری و بدهی‌های او باقی می‌ماند.`))return;try{await api(`/api/admin/managers/${id}`,{method:"DELETE"});toast("دسترسی مدیریت حذف شد؛ حساب بدهکاری فرد محفوظ است.");await loadManagers()}catch(e){toast(e.message)}}
$("#refreshManagers").addEventListener("click",()=>loadManagers().catch(e=>toast(e.message)));
let managerSearchTimer;
$("#managerSearch").addEventListener("input",()=>{clearTimeout(managerSearchTimer);$("#managerPersonId").value="";const term=$("#managerSearch").value.trim();if(!term){$("#managerSuggestions").innerHTML="";return;}managerSearchTimer=setTimeout(async()=>{try{const people=await api("/api/people/search?q="+encodeURIComponent(term));$("#managerSuggestions").innerHTML=people.map(p=>`<div class="suggestion" data-manager-person-id="${p.id}" data-name="${esc(p.full_name)}" data-phone="${esc(p.phone)}">${esc(p.full_name)} — ${esc(p.phone)}</div>`).join("")||'<div class="suggestion">فردی پیدا نشد.</div>';document.querySelectorAll("[data-manager-person-id]").forEach(el=>el.onclick=()=>{$("#managerPersonId").value=el.dataset.managerPersonId;$("#managerSearch").value=el.dataset.name+" — "+el.dataset.phone;$("#managerSuggestions").innerHTML="";});}catch(e){toast(e.message)}},220)});
$("#addManagerForm").addEventListener("submit",async e=>{e.preventDefault();const personId=$("#managerPersonId").value;if(!personId)return toast("ابتدا یک فرد را از پیشنهادها انتخاب کنید.");try{await api("/api/admin/managers",{method:"POST",body:JSON.stringify({personId})});toast("دسترسی مدیریت با موفقیت اضافه شد؛ حساب بدهکاری فرد نیز حفظ شد.");e.target.reset();$("#managerPersonId").value="";$("#managerSuggestions").innerHTML="";await loadManagers();}catch(err){toast(err.message)}});
// Choose manual or Excel workflow for adding debtors.
document.querySelectorAll("[data-person-mode]").forEach(b=>b.addEventListener("click",()=>{document.querySelectorAll("[data-person-mode]").forEach(x=>x.classList.toggle("active",x===b));const excel=b.dataset.personMode==="excel";$("#addPersonManual").classList.toggle("hidden",excel);$("#addPersonExcel").classList.toggle("hidden",!excel)}));
$("#addPersonForm").addEventListener("submit",async e=>{e.preventDefault();const f=new FormData(e.target);try{const result=await api("/api/admin/people",{method:"POST",body:JSON.stringify({fullName:f.get("fullName"),phone:f.get("phone"),nationalId:f.get("nationalId"),birthDate:f.get("birthDate")})});$("#addPersonMsg").textContent=result.message;e.target.reset();toast("بدهکار اضافه شد");await loadAdmin()}catch(err){$("#addPersonMsg").textContent=err.message;toast(err.message)}});
$("#excelForm").addEventListener("submit",async e=>{e.preventDefault();const fd=new FormData(e.target);try{const x=await api("/api/admin/import-people",{method:"POST",body:fd});$("#excelMsg").textContent=`انجام شد؛ جدید: ${fmt(x.inserted)}، به‌روزرسانی: ${fmt(x.updated)}، ردشده: ${fmt(x.skipped)} از ${fmt(x.total)} ردیف.`;e.target.reset();toast("اطلاعات اکسل پردازش شد");await loadAdmin()}catch(err){$("#excelMsg").textContent=err.message}});
$("#export").onclick=()=>{window.location.href="/api/admin/export-debts"};

// ---------------- Cultural portal UI ----------------
let portalDepartments=[];
const deptName = id => portalDepartments.find(d=>Number(d.id)===Number(id))?.title || 'عمومی';
function fillDeptSelect(el, includeAll=true) {
  if(!el)return;
  el.innerHTML=(includeAll?'<option value="">عمومی / همه مجموعه</option>':'')+portalDepartments.map(d=>`<option value="${d.id}">${esc(d.title)}</option>`).join('');
}
function portalTab(name) {
  document.querySelectorAll('[data-portal-tab]').forEach(b=>b.classList.toggle('active',b.dataset.portalTab===name));
  document.querySelectorAll('.portal-panel').forEach(p=>p.classList.toggle('hidden',p.id!=='portal-'+name));
  if(name==='requests')loadMyRequests().catch(e=>toast(e.message));
  if(name==='media')loadMedia().catch(e=>toast(e.message));
  if(name==='manage')loadManagePortal().catch(e=>toast(e.message));
}
async function loadPortal() {
  try {
    portalDepartments=await api('/api/departments');
    ['requestDepartment'].forEach(id=>{const el=document.getElementById(id);if(el)fillDeptSelect(el,true);});
    const managed=me.role==='admin'?portalDepartments:portalDepartments.filter(d=>d.canManage);
    ['announcementDepartment','mediaDepartment','pushDepartment'].forEach(id=>{
      const el=document.getElementById(id);if(el)el.innerHTML=(me.role==='admin'?'<option value="">عمومی / همه مجموعه</option>':'')+managed.map(d=>`<option value="${d.id}">${esc(d.title)}</option>`).join('');
    });
    const memberEl=document.getElementById('memberDepartment');if(memberEl)fillDeptSelect(memberEl,false);
    renderDepartments();
    const canPost=portalDepartments.some(d=>d.canManage)||me.role==='admin';
    const manageNav=document.querySelector('[data-portal-tab="manage"]');
    if(manageNav)manageNav.classList.toggle('hidden',!canPost);
    $('#announcementComposer').classList.toggle('hidden',!canPost);
    $('#pushComposer').classList.toggle('hidden',!(canPost));
    $('#adminDepartmentMembers').classList.toggle('hidden',me.role!=='admin');
    $('#enablePush').classList.remove('hidden');
    await Promise.all([loadAnnouncements(),loadMedia()]);
  } catch(e) { console.warn('Portal initialization:',e.message); }
}
async function loadAnnouncements() {
  const rows=await api('/api/announcements');
  $('#announcementList').innerHTML=rows.map(a=>`<article class="item"><div><strong>${esc(a.title)}</strong><small>${esc(a.department_title||'اطلاعیه عمومی')} · ${esc(a.category||'اطلاعیه')} · ${esc(a.author_name||'مجموعه')}</small><p>${esc(a.body).replace(/\n/g,'<br>')}</p><small>${a.cost_amount?`هزینه: ${fmt(a.cost_amount)} تومان · `:'بدون هزینه اعلام‌شده · '}${a.min_age!==null&&a.min_age!==undefined?`سن: ${fmt(a.min_age)} تا ${a.max_age===null?'':fmt(a.max_age)} · `:''}${esc(a.location||'')}</small>${a.registration_enabled?`<button class="btn secondary" type="button" data-register-announcement="${a.id}" data-title="${esc(a.title)}">ثبت‌نام / اعلام آمادگی</button>`:''}<small>${a.published_at?new Date(a.published_at).toLocaleString('fa-IR'):''}</small></div></article>`).join('')||'<div class="item muted">هنوز اطلاعیه‌ای منتشر نشده است.</div>';
  $('#announcementList').querySelectorAll('[data-register-announcement]').forEach(button=>button.addEventListener('click',()=>{portalTab('requests');$('#requestForm').elements.kind.value='ثبت‌نام / عضویت';$('#requestForm').elements.subject.value='ثبت‌نام: '+button.dataset.title;$('#requestForm').elements.message.value='سلام، برای شرکت در این برنامه اعلام آمادگی می‌کنم.';}));
}
function renderDepartments() {
  $('#departmentCards').innerHTML=portalDepartments.map(d=>`<article class="item"><div><strong>${esc(d.title)}</strong><small>${esc(d.description||'')}</small><small>${d.canManage?'دسترسی مدیریت یا انتشار دارید':'عضو / مخاطب'}</small></div><span class="status-pill">${d.canManage?'داشبورد مدیریتی':'مشاهده'}</span></article>`).join('');
}
document.querySelectorAll('[data-portal-tab]').forEach(b=>b.addEventListener('click',()=>portalTab(b.dataset.portalTab)));
$('#announcementForm').addEventListener('submit',async e=>{
  e.preventDefault();const f=new FormData(e.target),dt=f.get('publishAt');
  try{
    const result=await api('/api/announcements',{method:'POST',body:JSON.stringify({
      departmentId:f.get('departmentId'),title:f.get('title'),body:f.get('body'),category:f.get('category'),
      audience:f.get('audience'),publishAt:dt?new Date(dt).toISOString():new Date().toISOString(),
      costAmount:f.get('costAmount'),minAge:f.get('minAge'),maxAge:f.get('maxAge'),location:f.get('location'),
      registrationDeadline:f.get('registrationDeadline')?new Date(f.get('registrationDeadline')).toISOString():null,
      registrationEnabled:f.get('registrationEnabled')==='1'
    })});
    toast(result.status==='published'?'اطلاعیه منتشر شد.':'اطلاعیه در صف زمان‌بندی قرار گرفت.');
    e.target.reset();await loadAnnouncements();
  }catch(err){toast(err.message)}
});
$('#requestForm').addEventListener('submit',async e=>{
  e.preventDefault();const f=new FormData(e.target);
  try{await api('/api/requests',{method:'POST',body:JSON.stringify({kind:f.get('kind'),departmentId:f.get('departmentId'),subject:f.get('subject'),message:f.get('message')})});e.target.reset();toast('پیام شما ثبت شد.');await loadMyRequests();}
  catch(err){toast(err.message)}
});
async function loadMyRequests(){
  const rows=await api('/api/requests/mine');
  const status={new:'جدید',reviewing:'در حال بررسی',answered:'پاسخ داده‌شده',closed:'بسته‌شده'};
  $('#myRequests').innerHTML=rows.map(r=>`<article class="item"><div><strong>${esc(r.subject)}</strong><small>${esc(r.kind)} · ${esc(r.department_title||'عمومی')} · ${status[r.status]||r.status}</small><p>${esc(r.message)}</p>${r.response?`<p><b>پاسخ مجموعه:</b> ${esc(r.response)}</p>`:''}</div></article>`).join('')||'<div class="item muted">پیامی ثبت نکرده‌اید.</div>';
}
async function loadMedia(){
  const rows=await api('/api/media');
  $('#mediaList').innerHTML=rows.map(m=>`<article class="item"><div><strong>${esc(m.title)}</strong><small>${esc(m.department_title||'مجموعه')} · ${esc(m.author_name||'')}</small><p>${esc(m.description||'')}</p><a href="${esc(m.media_url)}" target="_blank" rel="noopener noreferrer">مشاهده ${m.media_type==='image'?'تصویر':m.media_type==='video'?'ویدئو':'محتوا'}</a></div></article>`).join('')||'<div class="item muted">هنوز محتوای رسانه‌ای ثبت نشده است.</div>';
}
$('#mediaForm').addEventListener('submit',async e=>{
  e.preventDefault();const f=new FormData(e.target);
  try{await api('/api/media',{method:'POST',body:JSON.stringify({departmentId:f.get('departmentId'),title:f.get('title'),description:f.get('description'),url:f.get('url'),type:f.get('type'),visibility:f.get('visibility')})});e.target.reset();toast('محتوا ثبت شد.');await loadMedia();}
  catch(err){toast(err.message)}
});
async function loadManagePortal(){
  const canManage=portalDepartments.filter(d=>d.canManage);
  $('#departmentManagerPanel').classList.toggle('hidden',!canManage.length);
  $('#managedDepartments').innerHTML=canManage.map(d=>`<div class="item"><div><strong>${esc(d.title)}</strong><small>سطح دسترسی: ${esc(d.permission||'مدیر مرکزی')}</small></div><span class="status-pill">فعال</span></div>`).join('');
  $('#requestManagerPanel').classList.toggle('hidden',!(canManage.length||me.role==='admin'));
  if(canManage.length||me.role==='admin'){
    try{
      const rows=await api('/api/requests/manage');
      $('#managedRequests').innerHTML=rows.map(r=>`<article class="item"><div><strong>${esc(r.subject)}</strong><small>${esc(r.full_name||'')} · ${esc(r.department_title||'عمومی')} · ${esc(r.status)}</small><p>${esc(r.message)}</p><textarea id="response-${r.id}" rows="2" placeholder="پاسخ به درخواست">${esc(r.response||'')}</textarea><select id="status-${r.id}"><option value="new">جدید</option><option value="reviewing">در حال بررسی</option><option value="answered">پاسخ داده شد</option><option value="closed">بسته شد</option></select><button class="btn secondary" type="button" onclick="updatePortalRequest(${r.id})">ثبت پاسخ و وضعیت</button></div></article>`).join('')||'<div class="item muted">درخواستی برای بررسی وجود ندارد.</div>';
      rows.forEach(r=>{const el=$(`#status-${r.id}`);if(el)el.value=r.status;});
    }catch(err){$('#managedRequests').innerHTML=`<p class="muted">${esc(err.message)}</p>`;}
  }
  $('#pushComposer').classList.toggle('hidden',!(canManage.length||me.role==='admin'));
}
window.updatePortalRequest=async id=>{
  try{await api(`/api/requests/${id}`,{method:'PATCH',body:JSON.stringify({status:$(`#status-${id}`).value,response:$(`#response-${id}`).value})});toast('درخواست به‌روزرسانی شد.');await loadManagePortal();}
  catch(e){toast(e.message)}
};
$('#departmentMemberForm').addEventListener('submit',async e=>{
  e.preventDefault();const f=new FormData(e.target),id=f.get('departmentId');
  try{await api(`/api/admin/departments/${id}/members`,{method:'POST',body:JSON.stringify({personId:f.get('personId'),permission:f.get('permission')})});e.target.reset();toast('دسترسی واحد ثبت شد.');}
  catch(err){toast(err.message)}
});
$('#pushForm').addEventListener('submit',async e=>{
  e.preventDefault();const f=new FormData(e.target);
  const button=e.submitter; if(button)button.disabled=true;
  try{
    const r=await api('/api/push/send',{method:'POST',body:JSON.stringify({departmentId:f.get('departmentId'),title:f.get('title'),body:f.get('body')})});
    if(!r.configured) throw new Error('تنظیمات اعلان ناقص است. در Cloudflare باید هر سه Secret با نام‌های '+(r.missing||[]).join('، ')+' ثبت شوند.');
    if(!r.subscriptions) toast(`ارسالی انجام نشد؛ از ${fmt(r.recipients)} مخاطب، هیچ‌کدام اعلان گوشی را فعال نکرده‌اند.`);
    else if(r.failed) toast(`ارسال موفق: ${fmt(r.sent)} از ${fmt(r.attempted)} دستگاه؛ ناموفق: ${fmt(r.failed)}. جزئیات در لاگ Worker است.`);
    else toast(`اعلان با موفقیت به ${fmt(r.sent)} دستگاه از ${fmt(r.recipients)} مخاطب تحویل سرویس اعلان شد.`);
  } catch(err){toast(err.message)}
  finally{if(button)button.disabled=false;}
});
function urlB64ToUint8Array(base64String){
  const padding='='.repeat((4-base64String.length%4)%4),base64=(base64String+padding).replace(/-/g,'+').replace(/_/g,'/');
  const raw=atob(base64);return Uint8Array.from([...raw].map(c=>c.charCodeAt(0)));
}
$('#enablePush').addEventListener('click',async()=>{
  try{
    if(!('serviceWorker' in navigator)||!('PushManager' in window))throw new Error('این مرورگر اعلان وب را پشتیبانی نمی‌کند.');
    const config=await api('/api/push/public-key');
    const publicKey=config.publicKey;
    if(!config.configured || !publicKey)throw new Error('تنظیمات اعلان در Cloudflare ناقص است. Secretهای لازم: '+(config.missing||['VAPID_PUBLIC_KEY']).join('، ')+'. مدیر سامانه باید آن‌ها را در Worker ثبت کند.');
    const permission=await Notification.requestPermission();
    if(permission!=='granted')throw new Error('اجازه اعلان داده نشد.');
    await navigator.serviceWorker.register('/sw.js');
    const reg=await navigator.serviceWorker.ready;
    const applicationServerKey=urlB64ToUint8Array(publicKey);
    let sub=await reg.pushManager.getSubscription();
    if(sub){
      const currentKey=sub.options?.applicationServerKey;
      const sameKey=currentKey && currentKey.byteLength===applicationServerKey.byteLength &&
        applicationServerKey.every((value,index)=>value===new Uint8Array(currentKey)[index]);
      if(!sameKey){await sub.unsubscribe();sub=null;}
    }
    if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey});
    await api('/api/push/subscribe',{method:'POST',body:JSON.stringify(sub)});
    toast('اعلان گوشی برای این حساب فعال شد.');
  }catch(err){toast(err.message)}
});

boot();
