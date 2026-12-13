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

app.onError((err,c)=>{console.error(err);return json(c,{error:'خطای داخلی سرور.'},500);});
app.notFound(c=>c.req.path.startsWith('/api/')?json(c,{error:'مسیر موردنظر پیدا نشد.'},404):c.env.ASSETS.fetch(c.req.raw));
export default {fetch:app.fetch};
