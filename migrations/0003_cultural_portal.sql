-- سامانه جامع فرهنگی: واحدها، دسترسی‌ها، اطلاعیه‌ها، درخواست‌ها، رسانه و اعلان‌ها
ALTER TABLE people ADD COLUMN birth_date TEXT;
ALTER TABLE people ADD COLUMN national_id_encrypted TEXT;

CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT OR IGNORE INTO departments(slug,title,description) VALUES
 ('heyat','هیئت','برنامه‌ها و فعالیت‌های هیئت'),
 ('ordoo','اردوها','ثبت‌نام و برنامه‌های اردویی'),
 ('salehin','حلقه صالحین','حلقه‌ها و فعالیت‌های تربیتی'),
 ('education','گروه آموزشی','کلاس‌ها و برنامه‌های آموزشی'),
 ('gatherings','اجتماعات','اجتماعات و مراسم عمومی'),
 ('operations','عملیاتی','برنامه‌های عملیاتی مجموعه'),
 ('media','رسانه','تولیدات و گزارش‌های رسانه‌ای'),
 ('finance','امور مالی','مدیریت مالی و بدهی‌ها');

CREATE TABLE IF NOT EXISTS department_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  permission TEXT NOT NULL DEFAULT 'manager' CHECK(permission IN ('manager','editor','viewer')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(department_id,person_id)
);
CREATE INDEX IF NOT EXISTS department_members_person_idx ON department_members(person_id);

CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  department_id INTEGER REFERENCES departments(id),
  author_id INTEGER NOT NULL REFERENCES people(id),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  category TEXT DEFAULT 'اطلاعیه',
  audience TEXT NOT NULL DEFAULT 'all' CHECK(audience IN ('all','department')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','scheduled','published','archived')),
  publish_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  published_at TEXT
);
ALTER TABLE announcements ADD COLUMN cost_amount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE announcements ADD COLUMN min_age INTEGER;
ALTER TABLE announcements ADD COLUMN max_age INTEGER;
ALTER TABLE announcements ADD COLUMN location TEXT;
ALTER TABLE announcements ADD COLUMN registration_deadline TEXT;
ALTER TABLE announcements ADD COLUMN registration_enabled INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS announcements_schedule_idx ON announcements(status,publish_at);
CREATE INDEX IF NOT EXISTS announcements_dept_idx ON announcements(department_id,status);

CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL REFERENCES people(id),
  department_id INTEGER REFERENCES departments(id),
  kind TEXT NOT NULL DEFAULT 'درخواست',
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','reviewing','answered','closed')),
  response TEXT,
  handled_by INTEGER REFERENCES people(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS requests_person_idx ON requests(person_id,created_at DESC);
CREATE INDEX IF NOT EXISTS requests_dept_idx ON requests(department_id,status);

CREATE TABLE IF NOT EXISTS media_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  department_id INTEGER REFERENCES departments(id),
  author_id INTEGER NOT NULL REFERENCES people(id),
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  media_url TEXT NOT NULL,
  media_type TEXT NOT NULL DEFAULT 'image' CHECK(media_type IN ('image','video','link')),
  visibility TEXT NOT NULL DEFAULT 'public' CHECK(visibility IN ('public','members')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  subscription_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS push_subscriptions_person_idx ON push_subscriptions(person_id);

CREATE TABLE IF NOT EXISTS notification_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  announcement_id INTEGER REFERENCES announcements(id),
  recipient_count INTEGER NOT NULL DEFAULT 0,
  sent_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
