'use strict';
/* Teacher Platform server. Node 22.13+ only, no installs needed (uses built-in SQLite).
   Serves the app from /public and the API under /api. See README.md. */
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = +process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC = path.join(__dirname, 'public'), DEVDIR = path.join(__dirname, 'dev');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'school.db'));
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS schools(id TEXT PRIMARY KEY, name TEXT, code TEXT UNIQUE, departments TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, school_id TEXT, role TEXT, name TEXT, email TEXT UNIQUE, salt TEXT, pw TEXT, department TEXT, status TEXT, seal TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS sessions(th TEXT PRIMARY KEY, user_id TEXT, expires INTEGER);
CREATE TABLE IF NOT EXISTS states(user_id TEXT PRIMARY KEY, rev INTEGER, json TEXT, updated TEXT);
CREATE TABLE IF NOT EXISTS photos(user_id TEXT, pid TEXT, mime TEXT, data BLOB, PRIMARY KEY(user_id, pid));
CREATE TABLE IF NOT EXISTS submissions(id TEXT PRIMARY KEY, school_id TEXT, owner_id TEXT, department TEXT, type TEXT, ref_id TEXT, title TEXT, version INTEGER, payload TEXT, hash TEXT, status TEXT, submitted_at TEXT,
  hod_by TEXT, hod_at TEXT, hod_decision TEXT, hod_comment TEXT, hod_code TEXT, batch_id TEXT, dht_by TEXT, dht_at TEXT, dht_decision TEXT, dht_comment TEXT, dht_code TEXT);
CREATE TABLE IF NOT EXISTS batches(id TEXT PRIMARY KEY, school_id TEXT, department TEXT, hod_id TEXT, title TEXT, status TEXT, created TEXT, dht_by TEXT, dht_at TEXT, dht_decision TEXT, dht_comment TEXT, dht_code TEXT);
CREATE TABLE IF NOT EXISTS schemes(id TEXT PRIMARY KEY, json TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS scheme_files(id TEXT PRIMARY KEY, title TEXT, grade TEXT, subject TEXT, term TEXT, name TEXT, mime TEXT, data BLOB, created TEXT);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, user_id TEXT, action TEXT, target TEXT);`);

/* ---------- helpers ---------- */
const all = (sql, ...p) => db.prepare(sql).all(...p), one = (sql, ...p) => db.prepare(sql).get(...p), run = (sql, ...p) => db.prepare(sql).run(...p);
const now = () => new Date().toISOString(), uid = () => crypto.randomUUID(), sha = s => crypto.createHash('sha256').update(s).digest('hex');
const meta = (k, gen) => { const r = one('SELECT v FROM meta WHERE k=?', k); if (r) return r.v; const v = gen(); run('INSERT INTO meta VALUES(?,?)', k, v); return v; };
const SECRET = process.env.STAMP_SECRET || meta('stamp_secret', () => crypto.randomBytes(32).toString('hex'));
const DEV_PATH = (process.env.DEV_PATH || '/_dev-' + meta('dev_path', () => crypto.randomBytes(6).toString('hex'))).replace(/\/+$/, '');
const DEV_USER = process.env.DEV_USER || '', DEV_PASS = process.env.DEV_PASS || '';
class HttpError extends Error { constructor(s, m) { super(m); this.status = s; } }
const bad = (s, m) => { throw new HttpError(s, m); };
const audit = (u, action, target) => run('INSERT INTO audit(ts,user_id,action,target) VALUES(?,?,?,?)', now(), u ? u.id : null, action, target || '');
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
const B32 = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const mkCode = (prefix, ...parts) => { const h = crypto.createHmac('sha256', SECRET).update(parts.join('|')).digest(); let s = ''; for (let i = 0; i < 10; i++) s += B32[h[i] % 32]; return `${prefix}-${s.slice(0, 5)}-${s.slice(5)}`; };
const DEFAULT_DEPTS = ['Mathematics', 'Sciences', 'Languages', 'Social Sciences', 'Business and Practical Subjects', 'Creative and Expressive Arts', 'Primary Section'];
const DEFAULT_ADMIN = ['Accounts', 'Procurement', 'Administration'];
const ROLES = ['head', 'dht', 'hod', 'teacher', 'staff'], TEACHING = ['teacher', 'hod'];
const cookieOf = (req, n) => { const m = (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(n + '=')); return m ? decodeURIComponent(m.slice(n.length + 1)) : ''; };
const limits = new Map();
function limit(key, max, ms) { const t = Date.now(); let r = limits.get(key); if (!r || r.until < t) r = { n: 0, until: t + ms }; r.n++; limits.set(key, r); if (r.n > max) bad(429, 'Too many attempts. Please wait and try again.'); }
const clearLimit = key => limits.delete(key);
const str = (v, min, max, label) => { v = String(v == null ? '' : v).trim(); if (v.length < min || v.length > max) bad(400, label + ' is required' + (max < 500 ? ' (up to ' + max + ' characters)' : '')); return v; };

/* ---------- newer tables and columns (safe to run on an existing database) ---------- */
db.exec(`CREATE TABLE IF NOT EXISTS notices(id TEXT PRIMARY KEY, school_id TEXT, from_id TEXT, audience TEXT, kind TEXT, body TEXT, due TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS notice_reads(notice_id TEXT, user_id TEXT, at TEXT, PRIMARY KEY(notice_id, user_id));
CREATE TABLE IF NOT EXISTS requests(id TEXT PRIMARY KEY, school_id TEXT, owner_id TEXT, department TEXT, type TEXT, title TEXT, amount REAL, payload TEXT, hash TEXT, status TEXT, version INTEGER, created TEXT, head_by TEXT, head_at TEXT, head_decision TEXT, head_comment TEXT, head_code TEXT);
CREATE TABLE IF NOT EXISTS subscriptions(user_id TEXT PRIMARY KEY, plan TEXT, active_until TEXT, updated TEXT);
CREATE TABLE IF NOT EXISTS payments(id TEXT PRIMARY KEY, user_id TEXT, school_id TEXT, plan TEXT, amount REAL, currency TEXT, method TEXT, reference TEXT, status TEXT, created TEXT, confirmed_at TEXT);`);
const addCol = (t, c, def) => { if (!all(`PRAGMA table_info(${t})`).some(x => x.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`); };
addCol('users', 'phone', 'TEXT'); addCol('users', 'phone_verified', 'INTEGER DEFAULT 0'); addCol('users', 'notify_email', 'INTEGER DEFAULT 1'); addCol('users', 'notify_sms', 'INTEGER DEFAULT 0'); addCol('users', 'last_digest', 'TEXT');
db.exec(`CREATE TABLE IF NOT EXISTS resets(th TEXT PRIMARY KEY, user_id TEXT, kind TEXT, expires INTEGER, tries INTEGER DEFAULT 0);`);
addCol('schools', 'admin_departments', 'TEXT'); addCol('schools', 'billing_mode', "TEXT DEFAULT 'pilot'"); addCol('schools', 'pilot_until', 'TEXT'); addCol('schools', 'covered_until', 'TEXT');

addCol('users', 'phone', 'TEXT'); addCol('users', 'phone_verified', 'INTEGER DEFAULT 0'); addCol('users', 'notify_email', 'INTEGER DEFAULT 1'); addCol('users', 'notify_sms', 'INTEGER DEFAULT 0'); addCol('users', 'must_change', 'INTEGER DEFAULT 0');
db.exec(`CREATE TABLE IF NOT EXISTS codes(id TEXT PRIMARY KEY, user_id TEXT, purpose TEXT, hash TEXT, expires INTEGER, attempts INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, user_id TEXT, channel TEXT, to_addr TEXT, subject TEXT, body TEXT, status TEXT, error TEXT);`);

/* ---------- phone numbers, email and SMS sending (providers set by environment variables) ---------- */
function normPhone(p) {
  let d = String(p || '').replace(/[^\d+]/g, ''); if (!d) return '';
  if (d.startsWith('+')) d = d.slice(1); else if (d.startsWith('00')) d = d.slice(2); else if (d.startsWith('0')) d = '260' + d.slice(1); else if (/^[79]\d{8}$/.test(d)) d = '260' + d;
  return /^\d{10,15}$/.test(d) ? '+' + d : null;
}
const mailReady = () => !!(process.env.MAIL_PROVIDER && process.env.MAIL_API_KEY && process.env.MAIL_FROM), smsReady = () => !!(process.env.SMS_PROVIDER === 'africastalking' && process.env.AT_API_KEY && process.env.AT_USERNAME);
async function sendEmail(to, subject, text) {
  if (!mailReady()) return { status: 'not-configured' }; const key = process.env.MAIL_API_KEY, from = process.env.MAIL_FROM;
  try {
    let r;
    if (process.env.MAIL_PROVIDER === 'resend') r = await fetch(process.env.MAIL_URL || 'https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to: [to], subject, text }) });
    else if (process.env.MAIL_PROVIDER === 'brevo') r = await fetch(process.env.MAIL_URL || 'https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify({ sender: { email: from, name: process.env.MAIL_FROM_NAME || 'Teacher Platform' }, to: [{ email: to }], subject, textContent: text }) });
    else return { status: 'bad-provider' };
    return r.ok ? { status: 'sent' } : { status: 'failed', error: 'HTTP ' + r.status };
  } catch (e) { return { status: 'failed', error: String(e.message).slice(0, 120) }; }
}
async function sendSms(to, text) {
  if (!smsReady()) return { status: 'not-configured' };
  try {
    const body = new URLSearchParams({ username: process.env.AT_USERNAME, to, message: String(text).slice(0, 300), ...(process.env.SMS_SENDER ? { from: process.env.SMS_SENDER } : {}) });
    const r = await fetch(process.env.SMS_URL || 'https://api.africastalking.com/version1/messaging', { method: 'POST', headers: { apiKey: process.env.AT_API_KEY, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body });
    return r.ok ? { status: 'sent' } : { status: 'failed', error: 'HTTP ' + r.status };
  } catch (e) { return { status: 'failed', error: String(e.message).slice(0, 120) }; }
}
async function deliver(u, channel, subject, body) {
  const to = channel === 'email' ? u.email : u.phone; if (!to) return;
  const r = channel === 'email' ? await sendEmail(to, subject, body) : await sendSms(to, subject ? subject + ': ' + body : body);
  run('INSERT INTO outbox(ts,user_id,channel,to_addr,subject,body,status,error) VALUES(?,?,?,?,?,?,?,?)', now(), u.id, channel, to, subject, String(body).slice(0, 500), r.status, r.error || null);
  if (r.status === 'not-configured') console.log(`[${channel} not set up] to ${to}: ${subject}`);
}
/* a reminder goes by email if the person wants it, and by SMS only for urgent items if they turned SMS on and verified the number */
function notify(u, subject, body, o = {}) {
  if (!u) return; if (u.notify_email && u.email) deliver(u, 'email', subject, body).catch(() => {});
  if (o.sms && u.notify_sms && u.phone && u.phone_verified) deliver(u, 'sms', subject, o.smsText || body).catch(() => {});
}
const notifyRole = (schoolId, role, dept, subject, body, o) => all("SELECT * FROM users WHERE school_id=? AND role=? AND status='active'", schoolId, role).filter(u => !dept || u.department === dept).forEach(u => notify(u, subject, body, o));
const userById = id => one('SELECT * FROM users WHERE id=?', id);
function makeCode(userId, purpose) {
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0'); run('DELETE FROM codes WHERE user_id=? AND purpose=?', userId, purpose);
  run('INSERT INTO codes(id,user_id,purpose,hash,expires,attempts) VALUES(?,?,?,?,?,0)', uid(), userId, purpose, sha(code + userId), Date.now() + 15 * 60000); return code;
}
function checkCode(userId, purpose, code) {
  const r = one('SELECT * FROM codes WHERE user_id=? AND purpose=?', userId, purpose); if (!r || r.expires < Date.now() || r.attempts >= 5) return false;
  run('UPDATE codes SET attempts=attempts+1 WHERE id=?', r.id); if (!safeEq(sha(String(code || '').trim() + userId), r.hash)) return false; run('DELETE FROM codes WHERE id=?', r.id); return true;
}
function findUser(id) { id = String(id || '').trim(); if (!id) return null; if (id.includes('@')) return one('SELECT * FROM users WHERE email=?', id.toLowerCase()); const p = normPhone(id); return p ? one('SELECT * FROM users WHERE phone=?', p) : null; }

/* ---------- sessions ---------- */
function startSession(res, req, userId) {
  const token = crypto.randomBytes(32).toString('base64url'), exp = Date.now() + 30 * 864e5;
  run('INSERT INTO sessions VALUES(?,?,?)', sha(token), userId, exp);
  const secure = process.env.COOKIE_SECURE === '1' || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `sid=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${30 * 86400}${secure ? '; Secure' : ''}`);
}
function sessionUser(req) {
  const t = cookieOf(req, 'sid'); if (!t) return null;
  const s = one('SELECT * FROM sessions WHERE th=?', sha(t)); if (!s || s.expires < Date.now()) return null;
  const u = one('SELECT * FROM users WHERE id=?', s.user_id); return u && u.status === 'active' ? u : null;
}
const pub = u => { const s = one('SELECT * FROM schools WHERE id=?', u.school_id); return { id: u.id, name: u.name, email: u.email || '', phone: u.phone || '', phoneVerified: !!u.phone_verified, notifyEmail: !!u.notify_email, notifySms: !!u.notify_sms, mustChange: !!u.must_change, smsAvailable: smsReady(), emailAvailable: mailReady(), role: u.role, department: u.department || '', seal: u.seal, school: { id: s.id, name: s.name, departments: JSON.parse(s.departments), adminDepartments: JSON.parse(s.admin_departments || 'null') || DEFAULT_ADMIN, code: ['head', 'dht'].includes(u.role) ? s.code : undefined } }; };

/* ---------- performance maths (numbers only, no pupil names leave the teacher's state) ---------- */
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
function classStats(c, assess, att) {
  const as = (assess || []).filter(a => a.classId === c.id && a.max), pup = [];
  (c.pupils || []).forEach(p => { const v = as.filter(a => a.scores && a.scores[p.id] != null).map(a => a.scores[p.id] / a.max * 100); if (v.length) pup.push(mean(v)); });
  const per = as.map(a => { const v = Object.values(a.scores || {}).map(s => s / a.max * 100); return v.length ? { date: a.date, avg: Math.round(mean(v)) } : null; }).filter(Boolean).sort((x, y) => x.date.localeCompare(y.date));
  let pr = 0, ab = 0; Object.keys(att || {}).forEach(k => { if (k.startsWith(c.id + '|')) Object.values(att[k]).forEach(v => { if (v === 'P') pr++; if (v === 'A') ab++; }); });
  const y = new Date().getFullYear(), terms = [0, 1, 2].map(t => { const v = per.filter(p => { const d = new Date(p.date + 'T00:00'); return d.getFullYear() === y && Math.floor(d.getMonth() / 4) === t; }).map(p => p.avg); return v.length ? Math.round(mean(v)) : null; });
  return { pup, avg: pup.length ? Math.round(mean(pup)) : null, pupils: (c.pupils || []).length, strong: pup.filter(v => v >= 70).length, watch: pup.filter(v => v >= 50 && v < 70).length, support: pup.filter(v => v < 50).length, present: pr, absent: ab, trend: per.slice(-8), terms };
}
function performance(user) {
  const users = all("SELECT * FROM users WHERE school_id=? AND role IN ('teacher','hod') AND status='active'", user.school_id).filter(u => user.role !== 'hod' || u.department === user.department);
  const classes = [], depts = {}; let allPup = [], present = 0, absent = 0;
  users.forEach(u => {
    const st = one('SELECT json FROM states WHERE user_id=?', u.id); if (!st) return;
    let S; try { S = JSON.parse(st.json); } catch (e) { return; }
    (S.classes || []).forEach(c => {
      const s = classStats(c, S.assess, S.att), d = depts[u.department] = depts[u.department] || { department: u.department, teachers: new Set(), classes: 0, pupils: 0, pup: [] };
      d.teachers.add(u.id); d.classes++; d.pupils += s.pupils; d.pup = d.pup.concat(s.pup); allPup = allPup.concat(s.pup); present += s.present; absent += s.absent;
      classes.push({ teacher: u.name, department: u.department, name: c.name, pupils: s.pupils, avg: s.avg, strong: s.strong, watch: s.watch, support: s.support, attendance: s.present + s.absent ? Math.round(s.present / (s.present + s.absent) * 100) : null, trend: s.trend, terms: s.terms });
    });
  });
  const rate = a => a.length ? Math.round(mean(a)) : null;
  return { school: { pupils: classes.reduce((a, c) => a + c.pupils, 0), classes: classes.length, avg: rate(allPup), strong: allPup.filter(v => v >= 70).length, watch: allPup.filter(v => v >= 50 && v < 70).length, support: allPup.filter(v => v < 50).length, attendance: present + absent ? Math.round(present / (present + absent) * 100) : null },
    departments: Object.values(depts).map(d => ({ department: d.department, teachers: d.teachers.size, classes: d.classes, pupils: d.pupils, avg: rate(d.pup) })), classes };
}

/* ---------- submissions ---------- */
const subOut = (s, withOwner) => ({ id: s.id, type: s.type, refId: s.ref_id, title: s.title, version: s.version, status: s.status, submittedAt: s.submitted_at, department: s.department,
  owner: withOwner ? (one('SELECT name FROM users WHERE id=?', s.owner_id) || {}).name : undefined,
  hod: s.hod_by ? { decision: s.hod_decision, comment: s.hod_comment, code: s.hod_code, at: s.hod_at, ...checker(s.hod_by, s) } : null,
  dht: s.dht_by ? { decision: s.dht_decision, comment: s.dht_comment, code: s.dht_code, at: s.dht_at, ...checker(s.dht_by, s) } : null, batchId: s.batch_id });
const checker = (id, s) => { const u = one('SELECT name, role, seal FROM users WHERE id=?', id) || {}; const sc = one('SELECT name FROM schools WHERE id=?', s.school_id) || {}; return { by: u.name, role: u.role, seal: u.seal, school: sc.name }; };
const subRow = id => one('SELECT * FROM submissions WHERE id=?', id) || bad(404, 'Not found');


/* ---------- API routes ---------- */
const routes = [];
const on = (method, pattern, opts, fn) => routes.push({ method, re: new RegExp('^' + pattern + '$'), opts, fn });

on('GET', '/api/school/([A-Z0-9]{4,10})', { auth: false }, c => { limit('sc' + c.ip, 60, 6e4); const s = one('SELECT name, departments, admin_departments FROM schools WHERE code=?', c.m[1]); if (!s) bad(404, 'School code not found'); return { name: s.name, departments: JSON.parse(s.departments), adminDepartments: JSON.parse(s.admin_departments || 'null') || DEFAULT_ADMIN }; });

on('POST', '/api/signup', { auth: false }, c => {
  limit('su' + c.ip, 15, 36e5);
  const b = c.body, role = b.role; if (!ROLES.includes(role)) bad(400, 'Choose a role');
  const name = str(b.name, 2, 80, 'Name'), email = String(b.email || '').trim().toLowerCase(), phone = normPhone(b.phone), pw = String(b.password || '');
  if (!email && !phone) bad(400, 'Enter an email or a mobile number'); if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) bad(400, 'Enter a valid email'); if (String(b.phone || '').trim() && phone === null) bad(400, 'Enter a valid mobile number, for example 0977 123 456');
  if (pw.length < 8) bad(400, 'Password must be at least 8 characters');
  if ((email && one('SELECT 1 FROM users WHERE email=?', email)) || (phone && one('SELECT 1 FROM users WHERE phone=?', phone))) bad(409, 'An account with this email or mobile number already exists');
  let school, status = 'pending', dept = '';
  if (role === 'head') {
    const sname = str(b.schoolName, 3, 120, 'School name'); let code; do { code = Array.from(crypto.randomBytes(6), x => B32[x % 32]).join(''); } while (one('SELECT 1 FROM schools WHERE code=?', code));
    let depts = Array.isArray(b.departments) ? b.departments.map(d => String(d).trim()).filter(Boolean).slice(0, 20) : []; if (!depts.length) depts = DEFAULT_DEPTS;
    let adm = Array.isArray(b.adminDepartments) ? b.adminDepartments.map(d => String(d).trim()).filter(Boolean).slice(0, 20) : []; if (!adm.length) adm = DEFAULT_ADMIN;
    school = { id: uid(), name: sname, code };
    run('INSERT INTO schools(id,name,code,departments,created,admin_departments,billing_mode,pilot_until) VALUES(?,?,?,?,?,?,?,?)', school.id, sname, code, JSON.stringify(depts), now(), JSON.stringify(adm), 'pilot', new Date(Date.now() + (+meta('pilot_days', () => '90')) * 864e5).toISOString().slice(0, 10)); status = 'active';
  } else {
    school = one('SELECT * FROM schools WHERE code=?', String(b.schoolCode || '').toUpperCase().trim()) || bad(404, 'School code not found. Ask your Head teacher for it.');
    if (['hod', 'teacher'].includes(role)) { dept = String(b.department || ''); if (!JSON.parse(school.departments).includes(dept)) bad(400, 'Choose your department'); }
    if (role === 'staff') { dept = String(b.department || ''); if (!(JSON.parse(school.admin_departments || 'null') || DEFAULT_ADMIN).includes(dept)) bad(400, 'Choose your section, for example Accounts or Procurement'); }
  }
  const user = { id: uid(), salt: crypto.randomBytes(16).toString('hex') };
  run('INSERT INTO users(id,school_id,role,name,email,salt,pw,department,status,seal,created,phone,phone_verified) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0)', user.id, school.id, role, name, email || null, user.salt, hashPw(pw, user.salt), dept, status, crypto.randomBytes(8).toString('hex'), now(), phone || null);
  audit({ id: user.id }, 'signup', role);
  if (status === 'active') { startSession(c.res, c.req, user.id); return { ok: true, pending: false, schoolCode: school.code }; }
  return { ok: true, pending: true };
});

on('POST', '/api/login', { auth: false }, c => {
  const email = String(c.body.email || c.body.id || '').toLowerCase().trim(), key = 'li' + c.ip + email; limit(key, 6, 9e5);
  const u = findUser(email);
  const okPw = u ? safeEq(hashPw(String(c.body.password || ''), u.salt), u.pw) : (hashPw('x', 'y'), false);
  if (!u || !okPw) bad(401, 'Email or password is incorrect');
  if (u.status === 'pending') bad(403, 'Your account is waiting for approval by your school.');
  if (u.status !== 'active') bad(403, 'This account is not active.');
  clearLimit(key); startSession(c.res, c.req, u.id); audit(u, 'login'); return pub(u);
});
on('POST', '/api/logout', { auth: true, free: true }, c => { run('DELETE FROM sessions WHERE th=?', sha(cookieOf(c.req, 'sid'))); c.res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'); return { ok: true }; });
on('GET', '/api/me', { auth: true }, c => pub(c.user));
on('POST', '/api/forgot', { auth: false }, c => {
  limit('fg' + c.ip, 10, 36e5); const id = String(c.body.id || '').trim(); limit('fge' + id.toLowerCase(), 4, 36e5);
  const u = findUser(id);
  if (u && u.status === 'active') { const code = makeCode(u.id, 'reset'), msg = `Your Teacher Platform reset code is ${code}. It expires in 15 minutes. If you did not ask for it, ignore this message.`; if (!id.includes('@') && u.phone_verified) deliver(u, 'sms', 'Password reset', msg).catch(() => {}); else if (u.email) deliver(u, 'email', 'Your password reset code', msg).catch(() => {}); audit(u, 'forgot'); }
  return { ok: true, message: 'If an account matches, a code has been sent. If you do not receive it, ask your Head teacher to reset your password.' };
});
on('POST', '/api/reset', { auth: false }, c => {
  limit('rs' + c.ip, 15, 36e5); const u = findUser(c.body.id), pw = String(c.body.password || ''); if (pw.length < 8) bad(400, 'Password must be at least 8 characters');
  if (!u || !checkCode(u.id, 'reset', c.body.code)) bad(400, 'That code is not correct or has expired');
  const salt = crypto.randomBytes(16).toString('hex'); run('UPDATE users SET salt=?, pw=?, must_change=0 WHERE id=?', salt, hashPw(pw, salt), u.id); run('DELETE FROM sessions WHERE user_id=?', u.id); audit(u, 'reset'); return { ok: true };
});
on('POST', '/api/me/contact', { auth: true, free: true }, c => {
  const u = c.user, b = c.body, phone = normPhone(b.phone), email = String(b.email == null ? u.email || '' : b.email).trim().toLowerCase();
  if (String(b.phone || '').trim() && phone === null) bad(400, 'Enter a valid mobile number, for example 0977 123 456');
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) bad(400, 'Enter a valid email'); if (!email && !phone) bad(400, 'Keep at least an email or a mobile number');
  if (phone && one('SELECT 1 FROM users WHERE phone=? AND id!=?', phone, u.id)) bad(409, 'That mobile number is already used by another account'); if (email && one('SELECT 1 FROM users WHERE email=? AND id!=?', email, u.id)) bad(409, 'That email is already used by another account');
  const changed = (phone || '') !== (u.phone || '');
  run('UPDATE users SET phone=?, email=?, phone_verified=?, notify_email=?, notify_sms=? WHERE id=?', phone || null, email || null, changed ? 0 : u.phone_verified, b.notifyEmail === false ? 0 : 1, b.notifySms ? 1 : 0, u.id);
  let needsCode = false; if (phone && (changed || !u.phone_verified) && smsReady()) { deliver({ ...u, phone }, 'sms', 'Verify your number', `Your Teacher Platform code is ${makeCode(u.id, 'phone')}. It expires in 15 minutes.`).catch(() => {}); needsCode = true; }
  return { ok: true, needsCode, smsAvailable: smsReady() };
});
on('POST', '/api/me/phone/verify', { auth: true, free: true }, c => { if (!checkCode(c.user.id, 'phone', c.body.code)) bad(400, 'That code is not correct or has expired'); run('UPDATE users SET phone_verified=1 WHERE id=?', c.user.id); return { ok: true }; });
on('POST', '/api/me/password', { auth: true, free: true }, c => {
  const u = c.user; if (!safeEq(hashPw(String(c.body.old || ''), u.salt), u.pw)) bad(403, 'Current password is incorrect');
  const nw = String(c.body.new || ''); if (nw.length < 8) bad(400, 'New password must be at least 8 characters');
  const salt = crypto.randomBytes(16).toString('hex'); run('UPDATE users SET salt=?, pw=?, must_change=0 WHERE id=?', salt, hashPw(nw, salt), u.id); run('DELETE FROM sessions WHERE user_id=?', u.id); startSession(c.res, c.req, u.id); audit(u, 'password'); return { ok: true };
});
on('GET', '/api/me/export', { auth: true }, c => { const u = c.user, st = one('SELECT json FROM states WHERE user_id=?', u.id); audit(u, 'export'); return { profile: pub(u), data: st ? JSON.parse(st.json) : null, submissions: all('SELECT id,type,title,version,status,submitted_at FROM submissions WHERE owner_id=?', u.id) }; });
on('POST', '/api/me/delete', { auth: true, free: true }, c => {
  const u = c.user; if (!safeEq(hashPw(String(c.body.password || ''), u.salt), u.pw)) bad(403, 'Password is incorrect');
  if (u.role === 'head') bad(400, 'The Head teacher account cannot be deleted here because it owns the school. Contact the developer.');
  ['states', 'photos', 'sessions'].forEach(t => run(`DELETE FROM ${t} WHERE user_id=?`, u.id)); run('DELETE FROM submissions WHERE owner_id=?', u.id); run('DELETE FROM requests WHERE owner_id=?', u.id); run('DELETE FROM subscriptions WHERE user_id=?', u.id); run('DELETE FROM users WHERE id=?', u.id);
  audit(null, 'account-deleted', u.id); c.res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'); return { ok: true };
});

/* teacher's own data */
on('GET', '/api/state', { roles: ROLES }, c => { const s = one('SELECT rev, json FROM states WHERE user_id=?', c.user.id); return s ? { rev: s.rev, data: JSON.parse(s.json) } : { rev: 0, data: null }; });
on('PUT', '/api/state', { roles: ROLES, limit: 6e6 }, c => {
  const cur = one('SELECT rev FROM states WHERE user_id=?', c.user.id), rev = cur ? cur.rev : 0;
  if (typeof c.body.data !== 'object' || !c.body.data) bad(400, 'No data');
  if (+c.body.rev !== rev) { c.status = 409; return { conflict: true, rev }; }
  run('INSERT INTO states VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET rev=excluded.rev, json=excluded.json, updated=excluded.updated', c.user.id, rev + 1, JSON.stringify(c.body.data), now()); return { rev: rev + 1 };
});
const PID = '([a-z0-9]{1,40})';
on('GET', '/api/photos/' + PID, { roles: TEACHING }, c => { const p = one('SELECT mime, data FROM photos WHERE user_id=? AND pid=?', c.user.id, c.m[1]); if (!p) bad(404, 'No photo'); return { raw: Buffer.from(p.data), mime: p.mime }; });
on('PUT', '/api/photos/' + PID, { roles: TEACHING, raw: true, limit: 6e5 }, c => {
  const mime = String(c.req.headers['content-type'] || ''); if (!/^image\/(jpeg|png|webp)$/.test(mime)) bad(400, 'Photo must be JPEG, PNG or WebP');
  run('INSERT INTO photos VALUES(?,?,?,?) ON CONFLICT(user_id,pid) DO UPDATE SET mime=excluded.mime, data=excluded.data', c.user.id, c.m[1], mime, c.body); return { ok: true };
});
on('DELETE', '/api/photos/' + PID, { roles: TEACHING }, c => { run('DELETE FROM photos WHERE user_id=? AND pid=?', c.user.id, c.m[1]); return { ok: true }; });

/* submissions: teacher -> HOD -> (batch) -> DHT */
const TYPES = ['test', 'record', 'iwp', 'register', 'plan', 'scheme', 'deptplan'];
on('POST', '/api/submissions', { roles: TEACHING, limit: 3e6 }, c => {
  const b = c.body, type = b.type; if (!TYPES.includes(type)) bad(400, 'Unknown document type');
  const title = str(b.title, 2, 160, 'Title'), ref = str(b.refId, 1, 80, 'Document'), payload = JSON.stringify(b.payload || {});
  const prev = one('SELECT MAX(version) v FROM submissions WHERE owner_id=? AND type=? AND ref_id=?', c.user.id, type, ref);
  run("UPDATE submissions SET status='superseded' WHERE owner_id=? AND type=? AND ref_id=? AND status IN ('submitted','returned')", c.user.id, type, ref);
  const id = uid(); run('INSERT INTO submissions(id,school_id,owner_id,department,type,ref_id,title,version,payload,hash,status,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', id, c.user.school_id, c.user.id, c.user.department, type, ref, title, ((prev && prev.v) || 0) + 1, payload, sha(payload), 'submitted', now());
  audit(c.user, 'submit', id); notifyRole(c.user.school_id, 'hod', c.user.department, 'A document is waiting for your check', `${c.user.name} submitted: ${title}`); return subOut(subRow(id));
});
on('GET', '/api/submissions/mine', { roles: TEACHING }, c => all("SELECT * FROM submissions WHERE owner_id=? AND status!='superseded' ORDER BY submitted_at DESC", c.user.id).map(s => subOut(s)));
on('GET', '/api/submissions/queue', { roles: ['hod'] }, c => {
  const rows = all("SELECT * FROM submissions WHERE school_id=? AND department=? AND status!='superseded' ORDER BY submitted_at DESC", c.user.school_id, c.user.department).map(s => subOut(s, true));
  const own = id => (subRow(id).owner_id === c.user.id);
  return { waiting: rows.filter(s => s.status === 'submitted' && !own(s.id)), ready: rows.filter(s => (s.status === 'hod_checked' || (s.status === 'submitted' && own(s.id))) && !s.batchId), sent: rows.filter(s => ['batched', 'dht_checked'].includes(s.status)), returned: rows.filter(s => s.status === 'returned') };
});
on('GET', '/api/submissions/' + '([0-9a-f-]{36})', { auth: true }, c => {
  const s = subRow(c.m[1]), u = c.user; let ok = s.owner_id === u.id || (u.role === 'hod' && s.department === u.department && s.school_id === u.school_id);
  if (!ok && u.role === 'dht' && s.school_id === u.school_id && s.batch_id) ok = true;
  if (!ok) bad(403, 'You cannot open this document');
  if (s.owner_id !== u.id) audit(u, 'view', s.id);
  return { ...subOut(s, true), payload: JSON.parse(s.payload) };
});
on('POST', '/api/submissions/' + '([0-9a-f-]{36})' + '/check', { roles: ['hod'] }, c => {
  const s = subRow(c.m[1]), u = c.user; if (s.school_id !== u.school_id || s.department !== u.department) bad(403, 'Not in your department');
  if (s.owner_id === u.id) bad(400, 'You cannot check your own document. It goes to the Deputy Head.'); if (s.status !== 'submitted') bad(409, 'This document is not waiting for a check');
  const dec = c.body.decision; if (!['approved', 'returned'].includes(dec)) bad(400, 'Choose approve or return'); const comment = String(c.body.comment || '').trim().slice(0, 800); if (dec === 'returned' && !comment) bad(400, 'Say what must be corrected');
  const at = now(), code = dec === 'approved' ? mkCode('HOD', 'hod', s.id, s.hash, u.id, at) : null;
  run('UPDATE submissions SET status=?, hod_by=?, hod_at=?, hod_decision=?, hod_comment=?, hod_code=? WHERE id=?', dec === 'approved' ? 'hod_checked' : 'returned', u.id, at, dec, comment, code, s.id); audit(u, 'hod-' + dec, s.id); notify(userById(s.owner_id), dec === 'approved' ? 'Your document was checked' : 'Your document was returned', `${s.title}: ${dec === 'approved' ? 'approved with the HOD stamp.' : comment}`, { sms: dec === 'returned', smsText: 'Document returned: ' + s.title }); return subOut(subRow(s.id), true);
});
on('POST', '/api/batches', { roles: ['hod'] }, c => {
  const u = c.user, ids = Array.isArray(c.body.ids) ? c.body.ids : []; if (!ids.length) bad(400, 'Choose at least one document');
  const subs = ids.map(subRow); subs.forEach(s => { const mine = s.owner_id === u.id && s.status === 'submitted'; if (s.department !== u.department || s.school_id !== u.school_id || s.batch_id || !(s.status === 'hod_checked' || mine)) bad(400, 'Only documents you have checked (or your own) can be sent to the Deputy Head'); });
  const id = uid(); run('INSERT INTO batches VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', id, u.school_id, u.department, u.id, str(c.body.title || u.department + ' documents', 2, 160, 'Title'), 'submitted', now(), null, null, null, null, null);
  subs.forEach(s => run("UPDATE submissions SET batch_id=?, status='batched' WHERE id=?", id, s.id)); audit(u, 'batch', id); notifyRole(u.school_id, 'dht', null, 'Documents waiting for your check', `${u.name} sent ${subs.length} document(s) from ${u.department}.`); return { id };
});
const batchOut = b => ({ id: b.id, title: b.title, department: b.department, status: b.status, created: b.created, hod: (one('SELECT name FROM users WHERE id=?', b.hod_id) || {}).name, count: one('SELECT COUNT(*) n FROM submissions WHERE batch_id=?', b.id).n,
  dht: b.dht_by ? { decision: b.dht_decision, comment: b.dht_comment, code: b.dht_code, at: b.dht_at, ...checker(b.dht_by, b) } : null });
on('GET', '/api/batches', { roles: ['hod', 'dht', 'head'] }, c => all("SELECT * FROM batches WHERE school_id=? ORDER BY created DESC", c.user.school_id).filter(b => c.user.role !== 'hod' || b.department === c.user.department).map(batchOut));
on('GET', '/api/batches/' + '([0-9a-f-]{36})', { roles: ['hod', 'dht'] }, c => {
  const b = one('SELECT * FROM batches WHERE id=?', c.m[1]) || bad(404, 'Not found'); if (b.school_id !== c.user.school_id || (c.user.role === 'hod' && b.department !== c.user.department)) bad(403, 'No access');
  return { ...batchOut(b), documents: all('SELECT * FROM submissions WHERE batch_id=? ORDER BY title', b.id).map(s => subOut(s, true)) };
});
on('POST', '/api/batches/' + '([0-9a-f-]{36})' + '/check', { roles: ['dht'] }, c => {
  const b = one('SELECT * FROM batches WHERE id=?', c.m[1]) || bad(404, 'Not found'); if (b.school_id !== c.user.school_id) bad(403, 'No access'); if (b.status !== 'submitted') bad(409, 'This batch has already been checked');
  const dec = c.body.decision; if (!['approved', 'returned'].includes(dec)) bad(400, 'Choose approve or return'); const comment = String(c.body.comment || '').trim().slice(0, 800); if (dec === 'returned' && !comment) bad(400, 'Say what must be corrected');
  const at = now(), u = c.user;
  if (dec === 'approved') { all('SELECT * FROM submissions WHERE batch_id=?', b.id).forEach(s => run("UPDATE submissions SET status='dht_checked', dht_by=?, dht_at=?, dht_decision='approved', dht_comment=?, dht_code=? WHERE id=?", u.id, at, comment, mkCode('DHT', 'dht', s.id, s.hash, u.id, at), s.id)); }
  else run("UPDATE submissions SET status=CASE WHEN hod_decision='approved' THEN 'hod_checked' ELSE 'submitted' END, batch_id=NULL, dht_comment=? WHERE batch_id=?", comment, b.id);
  run('UPDATE batches SET status=?, dht_by=?, dht_at=?, dht_decision=?, dht_comment=?, dht_code=? WHERE id=?', dec === 'approved' ? 'approved' : 'returned', u.id, at, dec, comment, dec === 'approved' ? mkCode('DHT', 'batch', b.id, u.id, at) : null, b.id); audit(u, 'dht-' + dec, b.id); notify(userById(b.hod_id), dec === 'approved' ? 'Your department batch was checked' : 'Your department batch was returned', `${b.title}: ${dec === 'approved' ? 'approved with the Deputy Head stamp.' : comment}`, { sms: dec === 'returned', smsText: 'Batch returned: ' + b.title }); return { ok: true };
});
on('GET', '/api/overview', { roles: ['hod', 'dht', 'head'] }, c => {
  const u = c.user, rows = all("SELECT department, status, COUNT(*) n FROM submissions WHERE school_id=? AND status!='superseded' GROUP BY department, status", u.school_id).filter(r => u.role !== 'hod' || r.department === u.department);
  const by = {}; rows.forEach(r => { const d = by[r.department] = by[r.department] || { department: r.department }; d[r.status] = r.n; });
  const oldest = one("SELECT MIN(submitted_at) t FROM submissions WHERE school_id=? AND status='submitted'", u.school_id).t;
  return { byDepartment: Object.values(by), oldestWaiting: oldest };
});
on('GET', '/api/performance', { roles: ['hod', 'dht', 'head'] }, c => performance(c.user));

/* staff and approvals */
const staffOut = u => ({ id: u.id, name: u.name, email: u.email || '', phone: u.phone || '', role: u.role, department: u.department, status: u.status });
on('GET', '/api/staff', { roles: ['head', 'dht', 'hod'] }, c => all('SELECT * FROM users WHERE school_id=? ORDER BY role, name', c.user.school_id).filter(u => c.user.role !== 'hod' || (u.role === 'teacher' && u.department === c.user.department)).map(staffOut));
const staffAct = status => c => {
  const t = one('SELECT * FROM users WHERE id=?', c.m[1]) || bad(404, 'Not found'), u = c.user; if (t.school_id !== u.school_id || t.id === u.id) bad(403, 'No access');
  const allowed = u.role === 'head' || (u.role === 'hod' && t.role === 'teacher' && t.department === u.department); if (!allowed) bad(403, 'You cannot manage this account');
  if (t.role === 'head') bad(403, 'No access'); run('UPDATE users SET status=? WHERE id=?', status, t.id); if (status !== 'active') run('DELETE FROM sessions WHERE user_id=?', t.id); else notify(t, 'Your account is approved', 'You can now sign in to Teacher Platform.'); audit(u, 'staff-' + status, t.id); return { ok: true };
};
on('POST', '/api/staff/' + '([0-9a-f-]{36})' + '/approve', { roles: ['head', 'hod'] }, staffAct('active'));
on('POST', '/api/staff/' + '([0-9a-f-]{36})' + '/disable', { roles: ['head', 'hod'] }, staffAct('disabled'));
on('POST', '/api/staff/' + '([0-9a-f-]{36})' + '/reset-password', { roles: ['head', 'hod'] }, c => {
  const t = userById(c.m[1]) || bad(404, 'Not found'), u = c.user; if (t.school_id !== u.school_id || t.id === u.id || t.role === 'head') bad(403, 'No access');
  if (!(u.role === 'head' || (u.role === 'hod' && t.role === 'teacher' && t.department === u.department))) bad(403, 'You cannot reset this account');
  const temp = Array.from(crypto.randomBytes(10), x => B32[x % 32]).join(''), salt = crypto.randomBytes(16).toString('hex');
  run('UPDATE users SET salt=?, pw=?, must_change=1 WHERE id=?', salt, hashPw(temp, salt), t.id); run('DELETE FROM sessions WHERE user_id=?', t.id); audit(u, 'reset-password', t.id); return { temporary: temp };
});
on('PUT', '/api/school/departments', { roles: ['head'] }, c => { const d = (Array.isArray(c.body.departments) ? c.body.departments : []).map(x => String(x).trim()).filter(Boolean).slice(0, 20); if (!d.length) bad(400, 'Add at least one department'); const ad = (Array.isArray(c.body.adminDepartments) ? c.body.adminDepartments : []).map(x => String(x).trim()).filter(Boolean).slice(0, 20); run('UPDATE schools SET departments=?, admin_departments=? WHERE id=?', JSON.stringify(d), JSON.stringify(ad.length ? ad : DEFAULT_ADMIN), c.user.school_id); return { departments: d, adminDepartments: ad.length ? ad : DEFAULT_ADMIN }; });

/* public stamp verification */
on('GET', '/api/verify/([A-Z]{3}-[A-Z0-9]{5}-[A-Z0-9]{5})', { auth: false }, c => {
  limit('vf' + c.ip, 60, 6e4); const code = c.m[1];
  const s = one('SELECT * FROM submissions WHERE hod_code=? OR dht_code=?', code, code);
  if (s) { const isH = s.hod_code === code, by = isH ? s.hod_by : s.dht_by, at = isH ? s.hod_at : s.dht_at, expect = isH ? mkCode('HOD', 'hod', s.id, s.hash, by, at) : mkCode('DHT', 'dht', s.id, s.hash, by, at);
    const intact = sha(s.payload) === s.hash && expect === code; return { valid: intact, kind: isH ? 'Head of Department check' : 'Deputy Head Teacher check', docType: s.type, title: s.title, version: s.version, ...checker(by, s), date: at };
  }
  const b = one('SELECT * FROM batches WHERE dht_code=?', code);
  if (b && b.dht_by) return { valid: mkCode('DHT', 'batch', b.id, b.dht_by, b.dht_at) === code, kind: 'Deputy Head Teacher check of a department batch', docType: 'batch', title: b.title, ...checker(b.dht_by, b), date: b.dht_at };
  const q = one('SELECT * FROM requests WHERE head_code=?', code);
  if (q && q.head_by) return { valid: mkCode('HDT', 'req', q.id, q.hash, q.head_by, q.head_at) === code && sha(q.payload) === q.hash, kind: 'Head Teacher approval', docType: q.type, title: q.title, version: q.version, ...checker(q.head_by, q), date: q.head_at };
  return { valid: false };
});

/* developer-supplied schemes of work (read by every signed-in user) */
on('GET', '/api/schemes', { auth: true }, c => ({ schemes: all('SELECT json FROM schemes ORDER BY created').map(r => JSON.parse(r.json)), files: all('SELECT id,title,grade,subject,term,name FROM scheme_files ORDER BY created') }));
on('GET', '/api/scheme-files/([0-9a-f-]{36})', { auth: true }, c => { const f = one('SELECT * FROM scheme_files WHERE id=?', c.m[1]) || bad(404, 'Not found'); return { raw: Buffer.from(f.data), mime: f.mime || 'application/octet-stream', filename: f.name }; });



/* ---------- messages and reminders from the Head teacher ---------- */
const audMatch = (n, u) => n.audience === 'all' || n.audience === 'role:' + u.role || (n.audience.startsWith('dept:') && n.audience.slice(5) === u.department) || n.audience === 'user:' + u.id;
on('POST', '/api/notices', { roles: ['head'] }, c => {
  const b = c.body, kind = b.kind === 'reminder' ? 'reminder' : 'comment', body = str(b.body, 2, 600, 'Message'), aud = String(b.audience || 'all');
  if (!(aud === 'all' || /^role:(dht|hod|teacher|staff)$/.test(aud) || aud.startsWith('dept:') || aud.startsWith('user:'))) bad(400, 'Choose who this is for');
  if (aud.startsWith('user:') && !one('SELECT 1 FROM users WHERE id=? AND school_id=?', aud.slice(5), c.user.school_id)) bad(400, 'Unknown person');
  const due = /^\d{4}-\d{2}-\d{2}$/.test(String(b.due || '')) ? b.due : null, id = uid();
  run('INSERT INTO notices VALUES(?,?,?,?,?,?,?,?)', id, c.user.school_id, c.user.id, aud, kind, body, due, now());
  all("SELECT * FROM users WHERE school_id=? AND status='active' AND role!='head'", c.user.school_id).filter(x => audMatch({ audience: aud }, x)).forEach(x => notify(x, kind === 'reminder' ? 'Reminder from the Head teacher' : 'Message from the Head teacher', body + (due ? '\nDue: ' + due : ''), { sms: kind === 'reminder', smsText: 'Head teacher: ' + body.slice(0, 120) }));
  return { id };
});
on('GET', '/api/notices', { auth: true }, c => {
  const u = c.user, rows = all('SELECT * FROM notices WHERE school_id=? ORDER BY created DESC LIMIT 200', u.school_id), out = {};
  if (u.role === 'head') out.sent = rows.map(n => ({ id: n.id, kind: n.kind, body: n.body, due: n.due, created: n.created, audience: n.audience, reads: one('SELECT COUNT(*) n FROM notice_reads WHERE notice_id=?', n.id).n }));
  out.inbox = u.role === 'head' ? [] : rows.filter(n => audMatch(n, u)).map(n => ({ id: n.id, kind: n.kind, body: n.body, due: n.due, created: n.created, read: !!one('SELECT 1 FROM notice_reads WHERE notice_id=? AND user_id=?', n.id, u.id) }));
  return out;
});
on('POST', '/api/notices/([0-9a-f-]{36})/read', { auth: true, free: true }, c => { const n = one('SELECT * FROM notices WHERE id=?', c.m[1]) || bad(404, 'Not found'); if (n.school_id !== c.user.school_id || !audMatch(n, c.user)) bad(403, 'No access'); run('INSERT OR IGNORE INTO notice_reads VALUES(?,?,?)', n.id, c.user.id, now()); return { ok: true }; });
on('DELETE', '/api/notices/([0-9a-f-]{36})', { roles: ['head'] }, c => { const n = one('SELECT * FROM notices WHERE id=?', c.m[1]); if (!n || n.school_id !== c.user.school_id) bad(404, 'Not found'); run('DELETE FROM notices WHERE id=?', n.id); run('DELETE FROM notice_reads WHERE notice_id=?', n.id); return { ok: true }; });

/* ---------- requests from Accounts, Procurement and other offices to the Head teacher ---------- */
const RTYPES = ['requisition', 'payment', 'budget', 'procurement', 'memo', 'plan'];
const reqOut = (r, withOwner) => ({ id: r.id, type: r.type, title: r.title, amount: r.amount, department: r.department, status: r.status, version: r.version, created: r.created, owner: withOwner ? (one('SELECT name FROM users WHERE id=?', r.owner_id) || {}).name : undefined, head: r.head_by ? { decision: r.head_decision, comment: r.head_comment, code: r.head_code, at: r.head_at, ...checker(r.head_by, r) } : null });
const reqRow = id => one('SELECT * FROM requests WHERE id=?', id) || bad(404, 'Not found');
on('POST', '/api/requests', { roles: ['staff', 'hod', 'dht'], limit: 1e6 }, c => {
  const b = c.body; if (!RTYPES.includes(b.type)) bad(400, 'Choose a type of request');
  const title = str(b.title, 2, 160, 'Title'), amount = Math.max(0, Number(b.amount) || 0), payload = JSON.stringify(b.payload || {}), ref = String(b.refId || ''); let version = 1;
  if (ref) { const p = one('SELECT * FROM requests WHERE id=? AND owner_id=?', ref, c.user.id); if (p && p.status === 'returned') { run("UPDATE requests SET status='superseded' WHERE id=?", p.id); version = p.version + 1; } }
  const id = uid(); run('INSERT INTO requests(id,school_id,owner_id,department,type,title,amount,payload,hash,status,version,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', id, c.user.school_id, c.user.id, c.user.department || (c.user.role === 'dht' ? 'Deputy Head' : 'Office'), b.type, title, amount, payload, sha(payload), 'submitted', version, now()); audit(c.user, 'request', id); notifyRole(c.user.school_id, 'head', null, 'A request needs your approval', `${c.user.name} (${c.user.department || c.user.role}) sent: ${title}${amount ? ' (K' + amount + ')' : ''}`); return reqOut(reqRow(id));
});
on('GET', '/api/requests/mine', { roles: ['staff', 'hod', 'dht'] }, c => all("SELECT * FROM requests WHERE owner_id=? AND status!='superseded' ORDER BY created DESC", c.user.id).map(r => reqOut(r)));
on('GET', '/api/requests/queue', { roles: ['head'] }, c => { const rows = all("SELECT * FROM requests WHERE school_id=? AND status!='superseded' ORDER BY created DESC", c.user.school_id).map(r => reqOut(r, true)); return { waiting: rows.filter(r => r.status === 'submitted'), decided: rows.filter(r => r.status !== 'submitted') }; });
on('GET', '/api/requests/([0-9a-f-]{36})', { auth: true }, c => { const r = reqRow(c.m[1]), u = c.user; if (!(r.owner_id === u.id || (u.role === 'head' && r.school_id === u.school_id))) bad(403, 'No access'); if (r.owner_id !== u.id) audit(u, 'view-request', r.id); return { ...reqOut(r, true), payload: JSON.parse(r.payload) }; });
on('POST', '/api/requests/([0-9a-f-]{36})/decide', { roles: ['head'] }, c => {
  const r = reqRow(c.m[1]); if (r.school_id !== c.user.school_id) bad(403, 'No access'); if (r.status !== 'submitted') bad(409, 'This request has already been decided');
  const dec = c.body.decision; if (!['approved', 'returned'].includes(dec)) bad(400, 'Choose approve or return'); const comment = String(c.body.comment || '').trim().slice(0, 800); if (dec === 'returned' && !comment) bad(400, 'Say what must be corrected');
  const at = now(), code = dec === 'approved' ? mkCode('HDT', 'req', r.id, r.hash, c.user.id, at) : null;
  run('UPDATE requests SET status=?, head_by=?, head_at=?, head_decision=?, head_comment=?, head_code=? WHERE id=?', dec === 'approved' ? 'approved' : 'returned', c.user.id, at, dec, comment, code, r.id); audit(c.user, 'head-' + dec, r.id); notify(userById(r.owner_id), dec === 'approved' ? 'Your request was approved' : 'Your request was returned', `${r.title}: ${dec === 'approved' ? 'approved by the Head teacher.' : comment}`, { sms: true, smsText: (dec === 'approved' ? 'Approved: ' : 'Returned: ') + r.title }); return reqOut(reqRow(r.id), true);
});

/* ---------- subscriptions: pilot, sponsored by the Ministry or a partner, or paid by each user ---------- */
const setMeta = (k, v) => run('INSERT INTO meta VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, String(v));
const todayStr = () => new Date().toISOString().slice(0, 10);
const prices = () => ({ monthly: { amount: +meta('price_monthly', () => '1.8'), currency: meta('price_monthly_cur', () => 'USD') }, yearly: { amount: +meta('price_yearly', () => '15.5'), currency: meta('price_yearly_cur', () => 'ZMW') }, instructions: meta('pay_instructions', () => '') });
function entitlement(u) {
  const s = one('SELECT * FROM schools WHERE id=?', u.school_id), t = todayStr();
  if (s.billing_mode === 'sponsored' && s.covered_until && s.covered_until >= t) return { ok: true, via: 'sponsored', until: s.covered_until };
  if ((s.billing_mode === 'pilot' || !s.billing_mode) && (!s.pilot_until || s.pilot_until >= t)) return { ok: true, via: 'pilot', until: s.pilot_until };
  const sub = one('SELECT * FROM subscriptions WHERE user_id=?', u.id);
  if (sub && sub.active_until >= t) return { ok: true, via: 'subscription', until: sub.active_until, plan: sub.plan };
  return { ok: false, via: 'none', until: sub ? sub.active_until : null };
}
on('GET', '/api/billing', { auth: true }, c => {
  const u = c.user, s = one('SELECT * FROM schools WHERE id=?', u.school_id), e = entitlement(u);
  return { entitled: e.ok, via: e.via, until: e.until || null, plan: e.plan || null, mode: s.billing_mode, pilotUntil: s.pilot_until, coveredUntil: s.covered_until, prices: prices(),
    pending: all("SELECT id,plan,amount,currency,method,reference,created FROM payments WHERE user_id=? AND status='pending'", u.id), history: all('SELECT plan,amount,currency,status,created FROM payments WHERE user_id=? ORDER BY created DESC LIMIT 6', u.id) };
});
on('POST', '/api/billing/pay', { auth: true, free: true }, c => {
  const b = c.body, plan = b.plan; if (!['monthly', 'yearly'].includes(plan)) bad(400, 'Choose monthly or yearly');
  const ref = str(b.reference, 4, 60, 'Payment reference'), method = ['mtn', 'airtel', 'zamtel', 'bank', 'other'].includes(b.method) ? b.method : 'other';
  if (one("SELECT COUNT(*) n FROM payments WHERE user_id=? AND status='pending'", c.user.id).n >= 3) bad(429, 'You already have payments waiting for confirmation.');
  const pr = prices()[plan]; run('INSERT INTO payments(id,user_id,school_id,plan,amount,currency,method,reference,status,created) VALUES(?,?,?,?,?,?,?,?,?,?)', uid(), c.user.id, c.user.school_id, plan, pr.amount, pr.currency, method, ref, 'pending', now()); return { ok: true };
});

/* ---------- developer area (secret path, separate login, never linked from the app) ---------- */
const devSessions = new Map();
const devOk = req => { const t = cookieOf(req, 'dsid'), e = devSessions.get(t); return !!(DEV_PASS && e && e > Date.now()); };
const D = DEV_PATH + '/api';
on('POST', D + '/login', { auth: false, dev: true }, c => {
  limit('dv' + c.ip, 8, 9e5); if (!DEV_USER || !DEV_PASS) bad(404, 'Not found');
  if (!safeEq(c.body.user || '', DEV_USER) || !safeEq(c.body.pass || '', DEV_PASS)) bad(401, 'Incorrect developer login');
  const t = crypto.randomBytes(24).toString('base64url'); devSessions.set(t, Date.now() + 4 * 36e5);
  c.res.setHeader('Set-Cookie', `dsid=${t}; HttpOnly; SameSite=Strict; Path=${DEV_PATH}; Max-Age=14400`); return { ok: true };
});
on('GET', D + '/schemes', { dev: true, auth: false, devAuth: true }, () => ({ schemes: all('SELECT json FROM schemes ORDER BY created').map(r => JSON.parse(r.json)), files: all('SELECT id,title,grade,subject,term,name FROM scheme_files ORDER BY created'), stats: { schools: one('SELECT COUNT(*) n FROM schools').n, users: one('SELECT COUNT(*) n FROM users').n } }));
on('POST', D + '/schemes', { dev: true, auth: false, devAuth: true, limit: 3e6 }, c => { const list = Array.isArray(c.body.schemes) ? c.body.schemes : []; list.forEach(s => { s.id = s.id || uid(); run('INSERT INTO schemes VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET json=excluded.json', String(s.id), JSON.stringify(s), now()); }); return { added: list.length }; });
on('DELETE', D + '/schemes/([^/]+)', { dev: true, auth: false, devAuth: true }, c => { run('DELETE FROM schemes WHERE id=?', decodeURIComponent(c.m[1])); return { ok: true }; });
on('POST', D + '/files', { dev: true, auth: false, devAuth: true, limit: 2.5e7 }, c => { const b = c.body, id = uid(); run('INSERT INTO scheme_files VALUES(?,?,?,?,?,?,?,?,?)', id, str(b.title, 2, 160, 'Title'), String(b.grade || ''), String(b.subject || ''), String(b.term || ''), str(b.name, 1, 160, 'File name').replace(/[\\/:*?"<>|]/g, '-'), String(b.mime || 'application/octet-stream'), Buffer.from(String(b.data || ''), 'base64'), now()); return { id }; });
on('DELETE', D + '/files/([0-9a-f-]{36})', { dev: true, auth: false, devAuth: true }, c => { run('DELETE FROM scheme_files WHERE id=?', c.m[1]); return { ok: true }; });


on('GET', D + '/billing', { dev: true, auth: false, devAuth: true }, () => ({ prices: prices(),
  payments: all("SELECT p.id, p.plan, p.amount, p.currency, p.method, p.reference, p.created, u.name, u.email, s.name school FROM payments p JOIN users u ON u.id=p.user_id JOIN schools s ON s.id=p.school_id WHERE p.status='pending' ORDER BY p.created"),
  schools: all('SELECT s.id, s.name, s.code, s.billing_mode mode, s.pilot_until pilotUntil, s.covered_until coveredUntil, (SELECT COUNT(*) FROM users u WHERE u.school_id=s.id) users FROM schools s ORDER BY s.created DESC') }));
on('POST', D + '/password-link', { dev: true, auth: false, devAuth: true }, c => {
  const u = one('SELECT * FROM users WHERE email=?', String(c.body.email || '').toLowerCase().trim()) || bad(404, 'No account with that email');
  const token = crypto.randomBytes(32).toString('base64url'); run('INSERT INTO resets(th,user_id,kind,expires) VALUES(?,?,?,?)', sha(token), u.id, 'reset', Date.now() + 36e5);
  return { link: (APP_URL() || '') + '/reset.html?token=' + token, name: u.name };
});
on('POST', D + '/billing/prices', { dev: true, auth: false, devAuth: true }, c => {
  const b = c.body, m = Number(b.monthly), y = Number(b.yearly); if (!(m > 0) || !(y > 0)) bad(400, 'Enter both prices as numbers above zero');
  setMeta('price_monthly', m); setMeta('price_yearly', y); setMeta('price_monthly_cur', String(b.monthlyCur || 'USD').slice(0, 4).toUpperCase()); setMeta('price_yearly_cur', String(b.yearlyCur || 'ZMW').slice(0, 4).toUpperCase()); setMeta('pay_instructions', String(b.instructions || '').slice(0, 600)); return prices();
});
on('POST', D + '/billing/payments/([0-9a-f-]{36})/(confirm|reject)', { dev: true, auth: false, devAuth: true }, c => {
  const p = one('SELECT * FROM payments WHERE id=?', c.m[1]); if (!p || p.status !== 'pending') bad(404, 'Not found');
  if (c.m[2] === 'reject') { run("UPDATE payments SET status='rejected' WHERE id=?", p.id); return { ok: true }; }
  const sub = one('SELECT * FROM subscriptions WHERE user_id=?', p.user_id), base = sub && sub.active_until > todayStr() ? sub.active_until : todayStr();
  const until = new Date(new Date(base + 'T00:00:00Z').getTime() + (p.plan === 'yearly' ? 365 : 30) * 864e5).toISOString().slice(0, 10);
  run('INSERT INTO subscriptions VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET plan=excluded.plan, active_until=excluded.active_until, updated=excluded.updated', p.user_id, p.plan, until, now());
  run("UPDATE payments SET status='confirmed', confirmed_at=? WHERE id=?", now(), p.id); return { ok: true, until };
});
on('POST', D + '/billing/schools/([0-9a-f-]{36})', { dev: true, auth: false, devAuth: true }, c => {
  const b = c.body, mode = b.mode, ok = d => d === '' || d == null || /^\d{4}-\d{2}-\d{2}$/.test(String(d)); if (!['pilot', 'sponsored', 'users'].includes(mode) || !ok(b.pilotUntil) || !ok(b.coveredUntil)) bad(400, 'Check the mode and dates');
  run('UPDATE schools SET billing_mode=?, pilot_until=?, covered_until=? WHERE id=?', mode, b.pilotUntil || null, b.coveredUntil || null, c.m[1]); return { ok: true };
});

/* ---------- daily reminder digest by email (and SMS for urgent items) ---------- */
function digestFor(u) {
  const rd = 7, items = [], cut = new Date(Date.now() - rd * 864e5).toISOString(), t = todayStr();
  if (['teacher', 'hod'].includes(u.role)) all("SELECT title FROM submissions WHERE owner_id=? AND status='returned'", u.id).forEach(x => items.push('Returned for correction: ' + x.title));
  if (u.role === 'hod') { const n = one("SELECT COUNT(*) n FROM submissions WHERE school_id=? AND department=? AND status='submitted' AND owner_id!=? AND submitted_at<?", u.school_id, u.department, u.id, cut).n; if (n) items.push(n + ' document(s) have waited more than ' + rd + ' days for your check'); }
  if (u.role === 'dht') { const n = one("SELECT COUNT(*) n FROM batches WHERE school_id=? AND status='submitted'", u.school_id).n; if (n) items.push(n + ' department batch(es) are waiting for your check'); }
  if (u.role === 'head') { const n = one("SELECT COUNT(*) n FROM requests WHERE school_id=? AND status='submitted'", u.school_id).n, p = one("SELECT COUNT(*) n FROM users WHERE school_id=? AND status='pending'", u.school_id).n; if (n) items.push(n + ' request(s) are waiting for your approval'); if (p) items.push(p + ' account(s) are waiting for your approval'); }
  if (['hod', 'teacher', 'dht', 'staff'].includes(u.role)) all('SELECT * FROM notices WHERE school_id=? AND due IS NOT NULL AND due<=?', u.school_id, t).filter(n => audMatch(n, u) && !one('SELECT 1 FROM notice_reads WHERE notice_id=? AND user_id=?', n.id, u.id)).forEach(n => items.push('Reminder from the Head teacher: ' + n.body.slice(0, 100)));
  return items;
}
async function runDigest() { let n = 0; for (const u of all("SELECT * FROM users WHERE status='active'")) { if (!u.notify_email && !u.notify_sms) continue; const it = digestFor(u); if (!it.length) continue; notify(u, 'Teacher Platform: things to do today', it.map(x => '- ' + x).join('\n'), { sms: true, smsText: it.length + ' item(s) need your attention in Teacher Platform.' }); n++; } return n; }

on('POST', D + '/digest', { dev: true, auth: false, devAuth: true }, async () => ({ sent: await runDigest() }));

/* ---------- HTTP plumbing ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.ico': 'image/x-icon' };
function secure(res, req) {
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  if (req.headers['x-forwarded-proto'] === 'https' || process.env.COOKIE_SECURE === '1') res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}
const readBody = (req, max) => new Promise((res, rej) => { const ch = []; let n = 0; req.on('data', d => { n += d.length; if (n > max) { rej(new HttpError(413, 'Too large')); req.destroy(); } else ch.push(d); }); req.on('end', () => res(Buffer.concat(ch))); req.on('error', rej); });
function send(res, status, obj) { const b = JSON.stringify(obj); res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(b); }
function serveFile(res, dir, rel) {
  let p = path.normalize(path.join(dir, rel === '/' ? 'index.html' : rel)); if (!p.startsWith(dir)) return send(res, 404, { error: 'Not found' });
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) return send(res, 404, { error: 'Not found' });
  res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); fs.createReadStream(p).pipe(res);
}
const server = http.createServer(async (req, res) => {
  secure(res, req); const url = new URL(req.url, 'http://x'), p = url.pathname, ip = (process.env.TRUST_PROXY === '1' && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '';
  try {
    if (p === DEV_PATH || p === DEV_PATH + '/') { if (!DEV_PASS) return send(res, 404, { error: 'Not found' }); return serveFile(res, DEVDIR, 'developer.html'); }
    if (p === DEV_PATH + '/dev.js') { if (!DEV_PASS) return send(res, 404, { error: 'Not found' }); return serveFile(res, DEVDIR, 'dev.js'); }
    if (p.startsWith('/api/') || p.startsWith(DEV_PATH + '/api/')) {
      const r = routes.find(x => x.method === req.method && x.re.test(p));
      if (!r) return send(res, 404, { error: 'Not found' });
      const c = { req, res, ip, url, m: p.match(r.re), status: 200 };
      if (r.opts.devAuth && !devOk(req)) return send(res, 401, { error: 'Developer login required' });
      if (r.opts.auth !== false && !r.opts.dev) { c.user = sessionUser(req); if (!c.user) return send(res, 401, { error: 'Please sign in' }); if (r.opts.roles && !r.opts.roles.includes(c.user.role)) return send(res, 403, { error: 'Your role cannot do this' }); }
      if (req.method !== 'GET' && req.headers['x-td'] !== '1') return send(res, 403, { error: 'Bad request' });
      if (c.user && req.method !== 'GET' && !r.opts.free && !entitlement(c.user).ok) return send(res, 402, { error: 'Your subscription has ended. Open More, then Subscription, to renew.', billing: true });
      if (req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE') { const buf = await readBody(req, r.opts.limit || 1e6); if (r.opts.raw) c.body = buf; else { try { c.body = buf.length ? JSON.parse(buf.toString()) : {}; } catch (e) { bad(400, 'Invalid JSON'); } } } else c.body = {};
      const out = await r.fn(c);
      if (out && out.raw) { res.writeHead(200, { 'Content-Type': out.mime, 'Cache-Control': 'private, no-store', ...(out.filename ? { 'Content-Disposition': 'attachment; filename="' + out.filename.replace(/"/g, '') + '"' } : {}) }); return res.end(out.raw); }
      return send(res, c.status, out);
    }
    if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
    return serveFile(res, PUBLIC, decodeURIComponent(p));
  } catch (e) { if (e instanceof HttpError) return send(res, e.status, { error: e.message }); console.error(e); return send(res, 500, { error: 'Something went wrong' }); }
});
if (require.main === module) {
  setInterval(() => { if (new Date().getUTCHours() >= 5 && meta('digest_date', () => '') !== todayStr()) { setMeta('digest_date', todayStr()); runDigest().catch(() => {}); } }, 36e5).unref();
  setInterval(() => { run('DELETE FROM sessions WHERE expires<?', Date.now()); for (const [k, v] of limits) if (v.until < Date.now()) limits.delete(k); for (const [k, v] of devSessions) if (v < Date.now()) devSessions.delete(k); }, 36e5).unref();
  server.listen(PORT, () => { console.log('Teacher Platform running on port ' + PORT); console.log(DEV_PASS ? 'Developer area: ' + DEV_PATH : 'Developer area is OFF. Set DEV_USER and DEV_PASS to turn it on.'); });
}
module.exports = { server, db, DEV_PATH, runDigest };
