import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import bcrypt from 'bcryptjs';
import * as XLSX from 'xlsx';

const app = new Hono();
const json = (c, data, status=200) => c.json(data, status);
const digits = v => String(v ?? '').replace(/[۰-۹]/g,d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\D/g,'');
const phoneNorm = v => digits(v);
const nationalNorm = v => digits(v).replace(/^0+/, '');
const money = v => Math.max(0, Math.round(Number(v)||0));
const idNum = v => Number.isSafeInteger(Number(v)) && Number(v)>0 ? Number(v) : 0;
const nowIso = () => new Date().toISOString();
const publicUser = u => ({id:u.id,name:u.full_name,phone:u.phone,role:(u.is_admin || u.role==='admin')?'admin':'user',mustChangePassword:!!u.must_change_password});
const db = c => c.env.DB;
const first = async (d, sql, ...args) => d.prepare(sql).bind(...args).first();
const all = async (d, sql, ...args) => (await d.prepare(sql).bind(...args).all()).results || [];
const run = async (d, sql, ...args) => d.prepare(sql).bind(...args).run();

async function sign(value, secret) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), {name:'HMAC',hash:'SHA-256'}, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)));
  return btoa(String.fromCharCode(...sig)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
async function sessionUser(c) {
  const token = getCookie(c, 'paygah_session'); if (!token) return null;
  const [sid, sig] = token.split('.'); if (!sid || !sig) return null;
  const expected = await sign(sid, c.env.SESSION_SECRET || 'CHANGE_THIS_SECRET_BEFORE_DEPLOY');
  if (sig !== expected) return null;
  const s = await first(db(c), `SELECT s.user_id,s.expires_at,p.id,p.full_name,p.phone,p.role,p.is_admin,p.must_change_password,p.active FROM sessions s JOIN people p ON p.id=s.user_id WHERE s.id=?`, sid);
  if (!s || !s.active || new Date(s.expires_at).getTime() < Date.now()) return null;
  return {id:s.id,full_name:s.full_name,phone:s.phone,role:s.role,is_admin:s.is_admin,must_change_password:s.must_change_password};
}
async function createSession(c, user) {
  const d=db(c), sid=crypto.randomUUID(), expires=new Date(Date.now()+12*60*60*1000).toISOString();
  await run(d,'INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES(?,?,?,?)',sid,user.id,expires,nowIso());
  const sig=await sign(sid,c.env.SESSION_SECRET || 'CHANGE_THIS_SECRET_BEFORE_DEPLOY');
  setCookie(c,'paygah_session',`${sid}.${sig}`,{httpOnly:true,secure:true,sameSite:'Lax',path:'/',maxAge:43200});
}
async function auth(c,next) {
  const u=await sessionUser(c); if(!u) return json(c,{error:'ابتدا وارد سامانه شوید.'},401);
  c.set('user',u); return next();
}
async function admin(c,next) {
  const u=await sessionUser(c); if(!u) return json(c,{error:'ابتدا وارد سامانه شوید.'},401);
  if(!(u.is_admin || u.role==='admin')) return json(c,{error:'دسترسی مدیر لازم است.'},403);
  c.set('user',u); return next();
}
const requireAuth=auth, requireAdmin=admin;

app.post('/api/setup/initial-admin', async c => {
  try {
    const token = c.req.header('Authorization') || '';
    if (!c.env.SETUP_TOKEN || token !== `Bearer ${c.env.SETUP_TOKEN}`) {
      return json(c, { error: 'دسترسی غیرمجاز است.' }, 401);
    }

    const name = String(c.env.ADMIN_NAME || '').trim();
    const phone = phoneNorm(c.env.ADMIN_PHONE);
    const password = String(c.env.ADMIN_PASSWORD || '');

    if (!name || phone.length < 10 || password.length < 12) {
      return json(c, { error: 'تنظیمات مدیر ناقص است.' }, 400);
    }

    const d = db(c);
    const existing = await first(d,
      "SELECT id FROM people WHERE active=1 AND (is_admin=1 OR role='admin') LIMIT 1"
    );

    if (existing) {
      return json(c, { error: 'مدیر فعال از قبل وجود دارد.' }, 409);
    }

    const duplicate = await first(d,
      'SELECT id FROM people WHERE phone=?', phone
    );

    if (duplicate) {
      return json(c, { error: 'این شماره قبلاً ثبت شده است.' }, 409);
    }

    const hash = await bcrypt.hash(password, 12);

    const result = await run(d,
      `INSERT INTO people
      (full_name,phone,national_id_hash,role,is_admin,
       must_change_password,active,created_at)
      VALUES(?,?,?,'admin',1,1,1,?)`,
      name, phone, hash, nowIso()
    );

    return json(c, {
      ok: true,
      message: 'مدیر اولیه ساخته شد.',
      id: result.meta.last_row_id
    });
  } catch (e) {
    console.error('Initial admin error:', e);
    return json(c, { error: 'خطای داخلی سرور.' }, 500);
  }
});

app.use('/api/*', async (c,next)=>{ if(c.req.method==='OPTIONS') return next(); await next(); });
app.get('/api/health', c=>json(c,{ok:true,service:'paygah-cloudflare',database:'D1'}));

app.post('/api/auth/login', async c=>{
  const body=await c.req.json(); const phone=phoneNorm(body.phone), password=String(body.password||'');
  if(!phone||!password) return json(c,{error:'شماره موبایل و رمز عبور را وارد کنید.'},400);
  const u=await first(db(c),'SELECT * FROM people WHERE phone=? AND active=1',phone);
  if(!u || !(await bcrypt.compare(password,u.national_id_hash))) return json(c,{error:'شماره موبایل یا رمز عبور اشتباه است.'},401);
  await createSession(c,u);
  await run(db(c),'UPDATE people SET last_login_at=? WHERE id=?',nowIso(),u.id);
  await run(db(c),'INSERT INTO login_history(person_id,logged_at) VALUES(?,?)',u.id,nowIso());
  return json(c,{user:publicUser(u)});
});
app.post('/api/auth/logout', async c=>{const u=await sessionUser(c); const token=getCookie(c,'paygah_session'); if(token) await run(db(c),'DELETE FROM sessions WHERE id=?',token.split('.')[0]); deleteCookie(c,'paygah_session',{path:'/'}); return json(c,{ok:true});});
app.get('/api/auth/me', async c=>{const u=await sessionUser(c);return json(c,{user:u?publicUser(u):null});});
app.post('/api/auth/change-password',requireAuth,async c=>{const body=await c.req.json(),p=String(body.password||'');if(p.length<10)return json(c,{error:'رمز جدید باید حداقل ۱۰ کاراکتر باشد.'},400);const hash=await bcrypt.hash(p,12);await run(db(c),'UPDATE people SET national_id_hash=?,must_change_password=0 WHERE id=?',hash,c.get('user').id);return json(c,{ok:true});});

app.get('/api/dashboard',requireAuth,async c=>{
 const d=db(c),u=c.get('user'),isAdmin=u.is_admin||u.role==='admin';
 const mine=await all(d,`SELECT debts.id,events.title,CASE WHEN events.is_legacy=1 THEN NULL ELSE events.event_date END AS event_date,debts.amount,debts.paid_amount,(debts.amount-debts.paid_amount) AS remaining,debts.note FROM debts JOIN events ON events.id=debts.event_id WHERE debts.person_id=? ORDER BY events.event_date DESC,debts.id DESC`,u.id);
 if(!isAdmin)return json(c,{debts:mine,total:mine.reduce((s,x)=>s+Number(x.remaining),0),count:mine.length});
 const sum=await first(d,'SELECT COALESCE(SUM(amount-paid_amount),0) total,COUNT(*) debt_count FROM debts WHERE amount>paid_amount');
 const people=await first(d,'SELECT COUNT(*) count FROM people WHERE active=1'); const events=await first(d,'SELECT COUNT(*) count FROM events WHERE active=1 AND is_legacy=0');
 const top=await all(d,`SELECT p.id,p.full_name,p.phone,COALESCE(SUM(d.amount-d.paid_amount),0) total FROM people p JOIN debts d ON d.person_id=p.id WHERE d.amount>d.paid_amount GROUP BY p.id HAVING SUM(d.amount-d.paid_amount)>0 ORDER BY total DESC LIMIT 10`);
 return json(c,{total:Number(sum.total),debtCount:Number(sum.debt_count),peopleCount:Number(people.count),eventCount:Number(events.count),topDebtors:top,myDebts:mine,myTotal:mine.reduce((s,x)=>s+Number(x.remaining),0)});
});
app.get('/api/people/search',requireAdmin,async c=>{const term=(c.req.query('q')||'').trim();if(!term)return json(c,[]);const phone=digits(term);const rows=await all(db(c),`SELECT id,full_name,phone FROM people WHERE active=1 AND (full_name LIKE ? OR (?<>'' AND phone LIKE ?)) ORDER BY full_name LIMIT 12`,`%${term}%`,phone,`%${phone}%`);return json(c,rows);});
app.get('/api/events',requireAuth,async c=>json(c,await all(db(c),'SELECT id,title,event_date,default_amount,description FROM events WHERE active=1 AND is_legacy=0 ORDER BY event_date DESC')));
app.get('/api/admin/events/:id/debtors',requireAdmin,async c=>{const id=idNum(c.req.param('id'));if(!id)return json(c,{error:'شناسه برنامه نامعتبر است.'},400);return json(c,await all(db(c),`SELECT p.id,p.full_name,p.phone,d.amount,d.paid_amount,(d.amount-d.paid_amount) remaining,d.note FROM debts d JOIN people p ON p.id=d.person_id JOIN events e ON e.id=d.event_id WHERE d.event_id=? AND e.is_legacy=0 AND d.amount>d.paid_amount ORDER BY remaining DESC,p.full_name`,id));});
app.post('/api/events',requireAdmin,async c=>{const b=await c.req.json();if(!b.title||!b.date)return json(c,{error:'عنوان و تاریخ الزامی است.'},400);const r=await run(db(c),'INSERT INTO events(title,event_date,default_amount,description,active,is_legacy,created_at) VALUES(?,?,?,?,1,0,?)',String(b.title).trim(),b.date,money(b.amount),String(b.description||''),nowIso());return json(c,await first(db(c),'SELECT * FROM events WHERE id=?',r.meta.last_row_id));});
app.put('/api/events/:id',requireAdmin,async c=>{const b=await c.req.json(),id=idNum(c.req.param('id'));await run(db(c),'UPDATE events SET title=?,event_date=?,default_amount=?,description=? WHERE id=? AND is_legacy=0',String(b.title||'').trim(),b.date,money(b.amount),String(b.description||''),id);const row=await first(db(c),'SELECT * FROM events WHERE id=? AND is_legacy=0',id);return row?json(c,row):json(c,{error:'برنامه پیدا نشد.'},404);});
app.delete('/api/events/:id',requireAdmin,async c=>{const id=idNum(c.req.param('id'));const e=await first(db(c),'SELECT id FROM events WHERE id=? AND is_legacy=0',id);if(!e)return json(c,{error:'برنامه پیدا نشد.'},404);const open=await first(db(c),'SELECT COUNT(*) count FROM debts WHERE event_id=? AND amount>paid_amount',id);if(Number(open.count)>0)return json(c,{error:'ابتدا بدهی‌های این برنامه را تسویه کنید.'},400);await run(db(c),'UPDATE events SET active=0 WHERE id=?',id);return json(c,{ok:true});});
app.post('/api/debts',requireAdmin,async c=>{const b=await c.req.json(),pid=idNum(b.personId),requested=String(b.eventId||'');if(!pid||!requested)return json(c,{error:'فرد و برنامه را انتخاب کنید.'},400);const p=await first(db(c),'SELECT id FROM people WHERE id=? AND active=1',pid);if(!p)return json(c,{error:'فرد انتخاب‌شده معتبر نیست.'},400);let eid,amount;if(requested==='legacy'){amount=money(b.amount);if(amount<=0)return json(c,{error:'برای بدهی گذشته، مبلغی بیشتر از صفر وارد کنید.'},400);const e=await first(db(c),'SELECT id FROM events WHERE is_legacy=1 AND active=1 LIMIT 1');if(!e)return json(c,{error:'گزینه بدهی گذشته پیدا نشد.'},500);eid=e.id;}else{eid=idNum(requested);const e=await first(db(c),'SELECT id,default_amount FROM events WHERE id=? AND active=1 AND is_legacy=0',eid);if(!e)return json(c,{error:'برنامه انتخاب‌شده معتبر نیست.'},400);amount=Number(e.default_amount);if(amount<=0)return json(c,{error:'مبلغ پیش‌فرض این برنامه صفر است؛ ابتدا مبلغ برنامه را اصلاح کنید.'},400);}
 await run(db(c),`INSERT INTO debts(person_id,event_id,amount,paid_amount,note,created_at) VALUES(?,?,?,0,?,?) ON CONFLICT(person_id,event_id) DO UPDATE SET amount=excluded.amount,note=excluded.note`,pid,eid,amount,String(b.note||''),nowIso());return json(c,await first(db(c),'SELECT * FROM debts WHERE person_id=? AND event_id=?',pid,eid));});
app.get('/api/admin/debts',requireAdmin,async c=>json(c,await all(db(c),`SELECT d.id,p.full_name,p.phone,e.title,CASE WHEN e.is_legacy=1 THEN NULL ELSE e.event_date END event_date,d.amount,d.paid_amount,d.amount-d.paid_amount remaining,d.note FROM debts d JOIN people p ON p.id=d.person_id JOIN events e ON e.id=d.event_id WHERE d.amount>d.paid_amount ORDER BY remaining DESC,p.full_name`)));
app.patch('/api/admin/debts/:id/payment',requireAdmin,async c=>{const id=idNum(c.req.param('id')),b=await c.req.json(),paid=money(b.paidAmount),d=await first(db(c),'SELECT id,amount,paid_amount FROM debts WHERE id=?',id);if(!d||paid>Number(d.amount))return json(c,{error:'مبلغ پرداختی نامعتبر است.'},400);if(paid===Number(d.amount)){await run(db(c),'DELETE FROM debts WHERE id=?',id);return json(c,{ok:true,deleted:true,message:'بدهی تسویه و از فهرست بدهکاران حذف شد.'});}await run(db(c),'UPDATE debts SET paid_amount=? WHERE id=?',paid,id);return json(c,{...(await first(db(c),'SELECT * FROM debts WHERE id=?',id)),deleted:false});});
app.delete('/api/admin/debts/:id',requireAdmin,async c=>{await run(db(c),'DELETE FROM debts WHERE id=?',idNum(c.req.param('id')));return json(c,{ok:true});});
app.get('/api/admin/managers',requireAdmin,async c=>json(c,await all(db(c),'SELECT id,full_name,phone,active,created_at FROM people WHERE is_admin=1 ORDER BY active DESC,full_name')));
app.post('/api/admin/managers',requireAdmin,async c=>{const b=await c.req.json(),id=idNum(b.personId);const p=await first(db(c),'SELECT id,full_name,phone,active,created_at FROM people WHERE id=? AND active=1 AND is_admin=0',id);if(!p)return json(c,{error:'این فرد پیدا نشد، غیرفعال است یا از قبل مدیر است.'},400);await run(db(c),"UPDATE people SET is_admin=1,role='admin' WHERE id=?",id);return json(c,await first(db(c),'SELECT id,full_name,phone,active,created_at FROM people WHERE id=?',id));});
app.delete('/api/admin/managers/:id',requireAdmin,async c=>{const id=idNum(c.req.param('id')),me=c.get('user');if(id===Number(me.id))return json(c,{error:'برای حذف دسترسی خودتان، ابتدا با حساب مدیر دیگری وارد شوید.'},400);const count=await first(db(c),'SELECT COUNT(*) count FROM people WHERE is_admin=1 AND active=1');const target=await first(db(c),'SELECT id FROM people WHERE id=? AND is_admin=1 AND active=1',id);if(!target)return json(c,{error:'مدیر فعال پیدا نشد.'},404);if(Number(count.count)<=1)return json(c,{error:'حداقل یک مدیر فعال باید در سامانه باقی بماند.'},400);await run(db(c),"UPDATE people SET is_admin=0,role='user' WHERE id=?",id);return json(c,{ok:true});});
app.post('/api/admin/people',requireAdmin,async c=>{const b=await c.req.json(),name=String(b.fullName||'').trim(),phone=phoneNorm(b.phone),nid=nationalNorm(b.nationalId);if(!name||phone.length<10||!nid)return json(c,{error:'نام، شماره موبایل معتبر و کد ملی الزامی است.'},400);const hash=await bcrypt.hash(nid,12);try{const r=await run(db(c),"INSERT INTO people(full_name,phone,national_id_hash,role,is_admin,must_change_password,active,created_at) VALUES(?,?,?,'user',0,1,1,?)",name,phone,hash,nowIso());return json(c,{person:await first(db(c),'SELECT id,full_name,phone FROM people WHERE id=?',r.meta.last_row_id),message:'بدهکار با موفقیت اضافه شد. رمز اولیه ورود، کد ملی است.'});}catch{return json(c,{error:'این شماره موبایل قبلاً در سامانه ثبت شده است.'},409);}});
app.get('/api/admin/people',requireAdmin,async c=>json(c,await all(db(c),`SELECT p.id,p.full_name,p.phone,p.active,p.is_admin,p.created_at,COALESCE(SUM(CASE WHEN d.amount>d.paid_amount THEN d.amount-d.paid_amount ELSE 0 END),0) remaining_total,SUM(CASE WHEN d.amount>d.paid_amount THEN 1 ELSE 0 END) active_debt_count FROM people p LEFT JOIN debts d ON d.person_id=p.id GROUP BY p.id ORDER BY p.active DESC,p.full_name`)));
app.put('/api/admin/people/:id',requireAdmin,async c=>{const b=await c.req.json(),id=idNum(c.req.param('id')),name=String(b.fullName||'').trim(),phone=phoneNorm(b.phone),np=String(b.newPassword||'');if(!id||!name||phone.length<10)return json(c,{error:'نام و شماره موبایل معتبر الزامی است.'},400);if(np&&np.length<10)return json(c,{error:'رمز جدید باید حداقل ۱۰ کاراکتر باشد.'},400);const duplicate=await first(db(c),'SELECT id FROM people WHERE phone=? AND id<>?',phone,id);if(duplicate)return json(c,{error:'این شماره موبایل برای فرد دیگری ثبت شده است.'},409);if(np){const hash=await bcrypt.hash(np,12);await run(db(c),'UPDATE people SET full_name=?,phone=?,national_id_hash=?,must_change_password=1 WHERE id=?',name,phone,hash,id);}else await run(db(c),'UPDATE people SET full_name=?,phone=? WHERE id=?',name,phone,id);const p=await first(db(c),'SELECT id,full_name,phone,active,is_admin FROM people WHERE id=?',id);return p?json(c,{person:p,passwordReset:!!np}):json(c,{error:'فرد پیدا نشد.'},404);});
app.delete('/api/admin/people/:id',requireAdmin,async c=>{const id=idNum(c.req.param('id')),me=c.get('user');if(id===Number(me.id))return json(c,{error:'امکان حذف حساب مدیر واردشده وجود ندارد.'},400);const p=await first(db(c),'SELECT id,is_admin,active FROM people WHERE id=?',id);if(!p||!p.active)return json(c,{error:'حساب فعال پیدا نشد.'},404);if(p.is_admin){const n=await first(db(c),'SELECT COUNT(*) count FROM people WHERE is_admin=1 AND active=1');if(Number(n.count)<=1)return json(c,{error:'حداقل یک مدیر فعال باید در سامانه باقی بماند.'},400);}await run(db(c),"UPDATE people SET active=0,is_admin=0,role='user' WHERE id=?",id);return json(c,{ok:true,deactivated:true,message:'حساب غیرفعال شد؛ سوابق مالی برای گزارش‌ها محفوظ ماند.'});});

async function readUpload(c){const form=await c.req.formData(),file=form.get('file');if(!file||typeof file.arrayBuffer!=='function')return null;return new Uint8Array(await file.arrayBuffer());}
app.post('/api/admin/import-people',requireAdmin,async c=>{try{const bytes=await readUpload(c);if(!bytes)return json(c,{error:'فایل اکسل انتخاب نشده است.'},400);const wb=XLSX.read(bytes,{type:'array'}),rows=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{defval:''});let inserted=0,updated=0,skipped=0;for(const row of rows){const vals={};for(const [k,v] of Object.entries(row))vals[String(k).trim().toLowerCase()]=v;const name=String(vals.name||vals.full_name||vals['نام و نام خانوادگی']||vals['نام']||'').trim(),phone=phoneNorm(vals.phone||vals.mobile||vals['شماره موبایل']||vals['تلفن']||''),nid=nationalNorm(vals.national_id||vals.nationalcode||vals['کد ملی']||vals['کدملی']||'');if(!name||phone.length<10||!nid){skipped++;continue;}const hash=await bcrypt.hash(nid,12),exists=await first(db(c),'SELECT id FROM people WHERE phone=?',phone);if(exists){await run(db(c),'UPDATE people SET full_name=?,national_id_hash=?,active=1 WHERE phone=?',name,hash,phone);updated++;}else{await run(db(c),"INSERT INTO people(full_name,phone,national_id_hash,role,is_admin,must_change_password,active,created_at) VALUES(?,?,?,'user',0,1,1,?)",name,phone,hash,nowIso());inserted++;}}return json(c,{inserted,updated,skipped,total:rows.length});}catch(e){console.error(e);return json(c,{error:'خواندن فایل اکسل ناموفق بود. ستون‌های فایل را بررسی کنید.'},400);}});
app.get('/api/admin/template',requireAdmin,c=>{const wb=XLSX.utils.book_new(),ws=XLSX.utils.aoa_to_sheet([['نام و نام خانوادگی','شماره موبایل','کد ملی'],['علی رضایی','09120000000','0012345678']]);XLSX.utils.book_append_sheet(wb,ws,'افراد');const bytes=XLSX.write(wb,{type:'array',bookType:'xlsx'});return new Response(bytes,{headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename=people-template.xlsx'}});});
app.get('/api/admin/export-debts',requireAdmin,async c=>{const rows=await all(db(c),`SELECT p.full_name AS 'نام',p.phone AS 'شماره موبایل',e.title AS 'برنامه',CASE WHEN e.is_legacy=1 THEN NULL ELSE e.event_date END AS 'تاریخ',d.amount AS 'مبلغ بدهی',d.paid_amount AS 'پرداخت شده',d.amount-d.paid_amount AS 'مانده',d.note AS 'توضیحات' FROM debts d JOIN people p ON p.id=d.person_id JOIN events e ON e.id=d.event_id ORDER BY p.full_name`);const ws=XLSX.utils.json_to_sheet(rows),wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'گزارش بدهی‌ها');const bytes=XLSX.write(wb,{type:'array',bookType:'xlsx'});return new Response(bytes,{headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename=debts-report.xlsx'}});});
app.get('/api/admin/login-history',requireAdmin,async c=>json(c,await all(db(c),`SELECT h.id,p.full_name,p.phone,h.logged_at FROM login_history h JOIN people p ON p.id=h.person_id ORDER BY h.logged_at DESC LIMIT 500`)));

// ---------------- Soroush Plus bot (Cloudflare Workers + D1) ----------------
const spDigits = value => String(value ?? '')
  .replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
  .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const spFa = value => spDigits(value).replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
const spMoney = value => spFa(Math.round(Number(value) || 0).toLocaleString('en-US')) + ' تومان';
function spJalali(value) {
  if (!value) return 'ثبت نشده';
  try {
    const [gy,gm,gd] = String(value).slice(0,10).split('-').map(Number);
    const gdm=[0,31,59,90,120,151,181,212,243,273,304,334], gy2=gm>2?gy+1:gy;
    let days=355666+365*gy+Math.floor((gy2+3)/4)-Math.floor((gy2+99)/100)+Math.floor((gy2+399)/400)+gd+gdm[gm-1];
    let jy=-1595+33*Math.floor(days/12053); days%=12053; jy+=4*Math.floor(days/1461); days%=1461;
    if(days>365){jy+=Math.floor((days-1)/365);days=(days-1)%365;}
    const jm=days<186?1+Math.floor(days/31):7+Math.floor((days-186)/30);
    const jd=days<186?1+days%31:1+(days-186)%30;
    return spFa(`${String(jy).padStart(4,'0')}/${String(jm).padStart(2,'0')}/${String(jd).padStart(2,'0')}`);
  } catch { return String(value); }
}
function spKeyboard(rows) {
  return {inline_keyboard:rows.map(row=>row.map(([text,data,url])=>url?({text,url}):({text,callback_data:data})))};
}
function spMenu(isAdmin=false, siteUrl='') {
  const rows=[[['💳 مشاهده بدهی من','my_debts'],['🔄 بروزرسانی','refresh']]];
  if(isAdmin) rows.push([['📊 مجموع بدهی کل','admin_total']]);
  rows.push([['🌐 ورود به سایت',null,siteUrl],['🚪 خروج','logout']]);
  return spKeyboard(rows);
}
function spApiBase(env) { return String(env.SOROUSH_API_BASE || 'https://api.splus.ir/bot').replace(/\/+$/,''); }

async function spApi(env, method, payload={}) {
  const token = String(env.SOROUSH_BOT_TOKEN || '').trim();
  if (!token) throw new Error('SOROUSH_BOT_TOKEN تنظیم نشده است.');

  // آدرس صحیح: /bot + TOKEN + /METHOD
  const url = `${spApiBase(env)}${token}/${method}`;

  const isGet = method === 'getMe';

  const response = await fetch(url, {
    method: isGet ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'PaygahMaliSoroushBot/1.0'
    },
    ...(isGet ? {} : { body: JSON.stringify(payload) })
  });

  const raw = await response.text();
  let body;

  try {
    body = JSON.parse(raw);
  } catch {
    throw new Error(`پاسخ نامعتبر سروش در ${method} (HTTP ${response.status})`);
  }

  if (!response.ok || (body.ok ?? body.OK) !== true) {
    throw new Error(
      `Soroush ${method}: ${body.description || body.message || 'درخواست ناموفق بود.'} (HTTP ${response.status})`
    );
  }

  return body.result ?? body.data ?? {};
}

async function spSend(env,chatId,text,replyMarkup) {
  const payload={chat_id:String(chatId),text:String(text)}; if(replyMarkup) payload.reply_markup=replyMarkup;
  return spApi(env,'sendMessage',payload);
}
async function spDeleteIncoming(env,chatId,messageId) {
  if(!messageId)return;
  try { await spApi(env,'deleteMessage',{chat_id:String(chatId),message_id:Number(messageId)}); }
  catch(e){console.warn('Soroush could not delete sensitive incoming message:',e.message);}
}
async function spSetFlow(env,chatId,step,phone=null) {
  await run(env.DB,`INSERT INTO soroush_bot_links(chat_id,flow_step,pending_phone,flow_expires_at,updated_at)
    VALUES(?,?,?,?,?) ON CONFLICT(chat_id) DO UPDATE SET person_id=NULL,flow_step=excluded.flow_step,
    pending_phone=excluded.pending_phone,flow_expires_at=excluded.flow_expires_at,updated_at=excluded.updated_at`,
    String(chatId),step,phone,new Date(Date.now()+10*60*1000).toISOString(),nowIso());
}
async function spClearFlow(env,chatId) {
  await run(env.DB,'UPDATE soroush_bot_links SET flow_step=NULL,pending_phone=NULL,flow_expires_at=NULL,updated_at=? WHERE chat_id=?',nowIso(),String(chatId));
}
async function spGetLink(env,chatId) {
  const row=await first(env.DB,`SELECT l.chat_id,l.person_id,l.pending_phone,l.flow_step,l.flow_expires_at,l.failed_attempts,l.locked_until,
    p.full_name,p.phone,p.is_admin,p.role,p.must_change_password,p.active
    FROM soroush_bot_links l LEFT JOIN people p ON p.id=l.person_id WHERE l.chat_id=?`,String(chatId));
  if(!row)return null;
  if(!row.person_id||!row.active)return {...row,user:null};
  return {...row,user:{id:row.person_id,name:row.full_name,phone:row.phone,role:(row.is_admin||row.role==='admin')?'admin':'user',mustChangePassword:!!row.must_change_password}};
}
async function spLogin(env,chatId,phone,password) {
  const link=await spGetLink(env,chatId);
  if(link?.locked_until&&new Date(link.locked_until).getTime()>Date.now()) return {error:`ورود موقتاً محدود است؛ حدود ${spFa(Math.ceil((new Date(link.locked_until).getTime()-Date.now())/60000))} دقیقه دیگر تلاش کنید.`};
  const normalizedPhone=phoneNorm(phone);
  const person=await first(env.DB,`SELECT id,full_name,phone,national_id_hash,role,is_admin,must_change_password,active FROM people WHERE phone=? AND active=1 LIMIT 1`,normalizedPhone);
  if(!person||!(await bcrypt.compare(String(password),person.national_id_hash))){
    const attempts=Number(link?.failed_attempts||0)+1,locked=attempts>=5;
    await run(env.DB,`INSERT INTO soroush_bot_links(chat_id,failed_attempts,locked_until,updated_at) VALUES(?,?,?,?)
      ON CONFLICT(chat_id) DO UPDATE SET failed_attempts=excluded.failed_attempts,locked_until=excluded.locked_until,updated_at=excluded.updated_at`,
      String(chatId),locked?0:attempts,locked?new Date(Date.now()+15*60*1000).toISOString():null,nowIso());
    await spClearFlow(env,chatId);
    return {error:locked?'به‌دلیل ۵ بار ورود ناموفق، ورود شما برای ۱۵ دقیقه محدود شد.':'شماره موبایل یا رمز عبور صحیح نیست.'};
  }
  await run(env.DB,`INSERT INTO soroush_bot_links(chat_id,person_id,failed_attempts,locked_until,updated_at) VALUES(?,?,0,NULL,?)
    ON CONFLICT(chat_id) DO UPDATE SET person_id=excluded.person_id,pending_phone=NULL,flow_step=NULL,flow_expires_at=NULL,
    failed_attempts=0,locked_until=NULL,updated_at=excluded.updated_at`,String(chatId),person.id,nowIso());
  return {user:{id:person.id,name:person.full_name,phone:person.phone,role:(person.is_admin||person.role==='admin')?'admin':'user',mustChangePassword:!!person.must_change_password}};
}
async function spLogout(env,chatId) {
  await run(env.DB,'UPDATE soroush_bot_links SET person_id=NULL,pending_phone=NULL,flow_step=NULL,flow_expires_at=NULL,updated_at=? WHERE chat_id=?',nowIso(),String(chatId));
}
async function spGetDashboard(env,personId) {
  const person=await first(env.DB,'SELECT id,full_name,phone,role,is_admin,must_change_password,active FROM people WHERE id=?',personId);
  if(!person||!person.active)return {error:'حساب شما غیرفعال شده است. با مدیر سامانه تماس بگیرید.'};
  const isAdmin=!!(person.is_admin||person.role==='admin');
  const debts=await all(env.DB,`SELECT d.id,e.title,CASE WHEN e.is_legacy=1 THEN NULL ELSE e.event_date END event_date,
    d.amount,d.paid_amount,(d.amount-d.paid_amount) remaining,d.note FROM debts d JOIN events e ON e.id=d.event_id
    WHERE d.person_id=? AND d.amount>d.paid_amount ORDER BY e.event_date DESC,d.id DESC`,personId);
  const data={user:{id:person.id,name:person.full_name,phone:person.phone,role:isAdmin?'admin':'user',mustChangePassword:!!person.must_change_password},debts,total:debts.reduce((s,d)=>s+Number(d.remaining),0),admin:null};
  if(isAdmin){
    const [sum,people,events]=await Promise.all([
      first(env.DB,'SELECT COALESCE(SUM(amount-paid_amount),0) total,COUNT(*) debt_count FROM debts WHERE amount>paid_amount'),
      first(env.DB,'SELECT COUNT(*) count FROM people WHERE active=1'),
      first(env.DB,'SELECT COUNT(*) count FROM events WHERE active=1 AND is_legacy=0')
    ]);
    data.admin={total:Number(sum.total),debtCount:Number(sum.debt_count),peopleCount:Number(people.count),eventCount:Number(events.count)};
  }
  return data;
}
function spMyReport(data,siteUrl) {
  const debts=data.debts||[],out=[`👤 گزارش مالی ${data.user.name||'کاربر'}`,'━━━━━━━━━━━━━━━━━━',`💰 مجموع مانده بدهی شما: ${spMoney(data.total)}`,`📌 تعداد موارد بدهی: ${spFa(debts.length)}`,''];
  if(!debts.length)out.push('✅ در حال حاضر بدهی ثبت‌شده و تسویه‌نشده‌ای برای حساب شما وجود ندارد.');
  else debts.forEach((d,i)=>out.push(`${spFa(i+1)}. 📍 ${d.title||'بدون عنوان'}`,`   📅 تاریخ برنامه: ${spJalali(d.event_date)}`,`   💳 مبلغ بدهی: ${spMoney(d.amount)}`,`   پرداخت‌شده: ${spMoney(d.paid_amount)}`,`   🔴 مانده: ${spMoney(d.remaining)}`,''));
  out.push('━━━━━━━━━━━━━━━━━━','🌐 مشاهده جزئیات بیشتر و ورود به سامانه:',siteUrl); return out.join('\n');
}
function spAdminReport(data,siteUrl) {
  const a=data.admin||{}; return ['📊 گزارش کلی سامانه مالی پایگاه شهدای گمنام','━━━━━━━━━━━━━━━━━━',`💰 مجموع کل مانده بدهی‌ها: ${spMoney(a.total)}`,`🧾 تعداد بدهی‌های باز: ${spFa(a.debtCount||0)}`,`👥 تعداد حساب‌های فعال: ${spFa(a.peopleCount||0)}`,`📅 تعداد برنامه‌های فعال: ${spFa(a.eventCount||0)}`,'','این آمار مستقیماً از دیتابیس اصلی سامانه دریافت شده است.','🌐 جزئیات بیشتر:',siteUrl].join('\n');
}
async function spHome(env,chatId,siteUrl) {
  const link=await spGetLink(env,chatId);
  if(!link?.user)return spSend(env,chatId,'👋 به ربات سامانه مالی پایگاه شهدای گمنام خوش آمدید.\n\nبرای مشاهده بدهی‌ها با شماره موبایل و رمز فعلی ورود به سایت وارد شوید.\n🔐 ورود فقط در گفتگوی خصوصی ربات انجام می‌شود.\n\n🌐 سایت: '+siteUrl,spKeyboard([[['🔐 ورود به حساب','login']],[['🌐 ورود به سایت',null,siteUrl]]]));
  const role=link.user.role==='admin'?'مدیر سامانه':'کاربر'; let msg=`سلام ${link.user.name} عزیز 🌷\nورود شما موفق است. نوع حساب: ${role}\nاز دکمه‌های زیر استفاده کنید.`;
  if(link.user.mustChangePassword)msg+='\n⚠️ رمز اولیه حساب هنوز تغییر نکرده است؛ برای امنیت بیشتر آن را در سایت تغییر دهید.';
  return spSend(env,chatId,msg,spMenu(link.user.role==='admin',siteUrl));
}
async function spHandleMessage(env,message,siteUrl) {
  const chat=message.chat||{},chatId=String(chat.id||''); if(!chatId)return;
  if(chat.type!=='private')return spSend(env,chatId,'🔐 برای حفظ امنیت، ورود و مشاهده اطلاعات مالی فقط در گفتگوی خصوصی ربات امکان‌پذیر است.');
  const text=String(message.text||'').trim(),command=text.toLowerCase(),link=await spGetLink(env,chatId);
  if(['/start','start','شروع','منو','منوی اصلی','/menu'].includes(command))return spHome(env,chatId,siteUrl);
  if(['/login','ورود'].includes(command)){await spSetFlow(env,chatId,'phone');return spSend(env,chatId,'🔐 شماره موبایل ثبت‌شده در سامانه را ارسال کنید.\nنمونه: 09123456789',spKeyboard([[['انصراف','cancel']]]));}
  if(['/logout','خروج'].includes(command)){await spLogout(env,chatId);return spSend(env,chatId,'از حساب خارج شدید.',spKeyboard([[['🔐 ورود مجدد','login']],[['🌐 سایت',null,siteUrl]]]));}
  if(['راهنما','/help'].includes(command))return spSend(env,chatId,'راهنمای ربات:\n۱) ورود با شماره موبایل و رمز فعلی سایت\n۲) مشاهده مجموع و جزئیات بدهی خود\n۳) مدیران می‌توانند مجموع بدهی کل را ببینند\n🌐 جزئیات بیشتر: '+siteUrl,spKeyboard([[['🔐 ورود','login']],[['🌐 سایت',null,siteUrl]]]));
  if(link?.flow_step){
    if(!link.flow_expires_at||new Date(link.flow_expires_at).getTime()<Date.now()){await spClearFlow(env,chatId);return spSend(env,chatId,'زمان ورود به پایان رسید. دوباره دکمه ورود را بزنید.',spKeyboard([[['🔐 ورود','login']]]));}
    if(link.flow_step==='phone'){
      const phone=phoneNorm(text);if(phone.length<10||phone.length>13)return spSend(env,chatId,'شماره موبایل معتبر نیست؛ دوباره وارد کنید.');
      await spSetFlow(env,chatId,'password',phone);await spDeleteIncoming(env,chatId,message.message_id);
      return spSend(env,chatId,'اکنون رمز فعلی ورود به سایت را ارسال کنید.\nاگر رمز سایت را تغییر داده‌اید، همان رمز جدید را وارد کنید.\n\n⚠️ پس از دریافت رمز، ربات تلاش می‌کند پیام آن را از گفتگو حذف کند.',spKeyboard([[['انصراف','cancel']]]));
    }
    if(link.flow_step==='password'){
      await spDeleteIncoming(env,chatId,message.message_id);
      const result=await spLogin(env,chatId,link.pending_phone,text);
      if(result.error)return spSend(env,chatId,result.error+'\nبرای تلاش دوباره، دکمه ورود را بزنید.',spKeyboard([[['🔐 تلاش دوباره','login']]]));
      const data=await spGetDashboard(env,result.user.id);if(data.error)return spSend(env,chatId,data.error);
      await spSend(env,chatId,'✅ ورود با موفقیت انجام شد.',spMenu(result.user.role==='admin',siteUrl));
      await spSend(env,chatId,spMyReport(data,siteUrl),spMenu(result.user.role==='admin',siteUrl));
      if(result.user.mustChangePassword)await spSend(env,chatId,'⚠️ رمز اولیه حساب هنوز تغییر نکرده است. پیشنهاد می‌شود آن را در سایت تغییر دهید:\n'+siteUrl);
      return;
    }
  }
  return spHome(env,chatId,siteUrl);
}
async function spHandleCallback(env,query,siteUrl) {
  const message=query.message||{},chat=message.chat||{},chatId=String(chat.id||'');
  if(query.id)spApi(env,'answerCallbackQuery',{callback_query_id:String(query.id)}).catch(e=>console.warn('Soroush callback acknowledgement failed:',e.message));
  if(!chatId||chat.type!=='private')return;
  const action=String(query.data||'').toLowerCase();
  if(action==='cancel'){await spClearFlow(env,chatId);const link=await spGetLink(env,chatId);return spSend(env,chatId,'عملیات لغو شد.',spMenu(link?.user?.role==='admin',siteUrl));}
  if(action==='login'){await spSetFlow(env,chatId,'phone');return spSend(env,chatId,'🔐 شماره موبایل ثبت‌شده در سامانه را ارسال کنید.\nاطلاعات ورود را فقط در گفتگوی خصوصی ربات ارسال کنید.',spKeyboard([[['انصراف','cancel']]]));}
  if(action==='logout'){await spLogout(env,chatId);return spSend(env,chatId,'از حساب خارج شدید.',spKeyboard([[['🔐 ورود مجدد','login']],[['🌐 سایت',null,siteUrl]]]));}
  if(action==='website')return spSend(env,chatId,'🌐 ورود و مشاهده جزئیات کامل:\n'+siteUrl);
  if(['my_debts','refresh','admin_total'].includes(action)){
    const link=await spGetLink(env,chatId);if(!link?.user)return spSend(env,chatId,'ابتدا وارد حساب خود شوید.',spKeyboard([[['🔐 ورود','login']]]));
    const data=await spGetDashboard(env,link.user.id);if(data.error)return spSend(env,chatId,data.error,spKeyboard([[['🔐 ورود','login']]]));
    if(action==='admin_total'){if(data.user.role!=='admin')return spSend(env,chatId,'⛔ این بخش فقط برای مدیران سامانه فعال است.');return spSend(env,chatId,spAdminReport(data,siteUrl),spMenu(true,siteUrl));}
    return spSend(env,chatId,spMyReport(data,siteUrl),spMenu(data.user.role==='admin',siteUrl));
  }
}
async function spWebhookSecret(env) {
  if(env.SOROUSH_WEBHOOK_SECRET)return String(env.SOROUSH_WEBHOOK_SECRET).trim();
  const token=String(env.SOROUSH_BOT_TOKEN||'').trim();if(!token)return '';
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('paygah-soroush-webhook:'+token));
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
async function spProcessUpdate(env,update,siteUrl) {
  if(update.update_id!==undefined&&update.update_id!==null){
    const result=await run(env.DB,'INSERT INTO soroush_bot_updates(update_id,created_at) VALUES(?,?) ON CONFLICT(update_id) DO NOTHING',String(update.update_id),nowIso());
    if(Number(result.meta?.changes||0)===0)return;
  }
  if(update.callback_query)await spHandleCallback(env,update.callback_query,siteUrl);
  else if(update.message)await spHandleMessage(env,update.message,siteUrl);
}
app.post('/api/soroush/webhook/:secret',async c=>{
  const expected=await spWebhookSecret(c.env);
  if(!expected||c.req.param('secret')!==expected)return json(c,{error:'Not found'},404);
  const update=await c.req.json().catch(()=>({}));
  const siteUrl=String(c.env.SITE_URL||new URL(c.req.url).origin).replace(/\/$/,'');
  c.executionCtx.waitUntil(spProcessUpdate(c.env,update,siteUrl).catch(e=>console.error('Soroush webhook processing failed:',e.message)));
  return json(c,{ok:true});
});
// Call this once after setting the Soroush secrets. It is protected by SETUP_TOKEN.
app.post('/api/soroush/setup',async c=>{
  const authHeader=c.req.header('Authorization')||'';
  if(!c.env.SETUP_TOKEN||authHeader!==`Bearer ${c.env.SETUP_TOKEN}`)return json(c,{error:'دسترسی غیرمجاز است.'},401);
  try {
    const siteUrl=String(c.env.SITE_URL||new URL(c.req.url).origin).replace(/\/$/,'');
    if(!siteUrl.startsWith('https://'))return json(c,{error:'SITE_URL باید آدرس HTTPS باشد.'},400);
    const me=await spApi(c.env,'getMe',{}),secret=await spWebhookSecret(c.env);
    await spApi(c.env,'setWebhook',{url:`${siteUrl}/api/soroush/webhook/${secret}`,max_connections:20,allowed_updates:JSON.stringify(['message','callback_query'])});
    return json(c,{ok:true,message:'ربات سروش متصل شد و Webhook ثبت شد.',botId:me.id?String(me.id):null,username:me.username||null,webhook:`${siteUrl}/api/soroush/webhook/${secret}`});
  } catch(e) { console.error('Soroush setup failed:',e); return json(c,{error:'اتصال ربات ناموفق بود: '+e.message},502); }
});
// -----------------------------------------------------------------------------

app.onError((err,c)=>{console.error(err);return json(c,{error:'خطای داخلی سرور.'},500);});
app.notFound(c=>c.req.path.startsWith('/api/')?json(c,{error:'مسیر موردنظر پیدا نشد.'},404):c.env.ASSETS.fetch(c.req.raw));
export default {fetch:app.fetch};
