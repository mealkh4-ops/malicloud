import bcrypt from 'bcryptjs';
import fs from 'node:fs';

const [name, phone, password] = process.argv.slice(2);
if (!name || !phone || !password || password.length < 12) {
  console.error('روش استفاده: node scripts-create-admin.js "نام مدیر" 09120000000 "رمز حداقل ۱۲ کاراکتر"');
  process.exit(1);
}
const normalizedPhone = String(phone).replace(/[۰-۹]/g,d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\D/g,'');
if (normalizedPhone.length < 10) { console.error('شماره موبایل معتبر نیست.'); process.exit(1); }
const hash = await bcrypt.hash(password, 12);
const esc = s => String(s).replace(/'/g,"''");
const sql = `INSERT INTO people(full_name,phone,national_id_hash,role,is_admin,must_change_password,active,created_at) VALUES('${esc(name)}','${normalizedPhone}','${hash}','admin',1,0,1,CURRENT_TIMESTAMP) ON CONFLICT(phone) DO UPDATE SET full_name=excluded.full_name,national_id_hash=excluded.national_id_hash,role='admin',is_admin=1,must_change_password=0,active=1;\n`;
fs.writeFileSync('admin-seed.sql', sql, { mode: 0o600 });
console.log('فایل admin-seed.sql ساخته شد. اکنون اجرا کنید:');
console.log('npx wrangler d1 execute paygah-mali-db --remote --file=./admin-seed.sql');
console.log('پس از اجرای موفق، فایل admin-seed.sql را حذف کنید.');
