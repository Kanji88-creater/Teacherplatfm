/* Run: node test-new.js  Checks notices, office staff requests, sign-up by phone, forgot password, email/SMS, and subscriptions. */
const { spawn } = require('child_process'), os = require('os'), fs = require('fs'), path = require('path'), http = require('http');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tn-')), PORT = 4300 + Math.floor(Math.random() * 90), MP = PORT + 100, B = 'http://localhost:' + PORT;
const mails = [], smss = [];
const mock = http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => { (req.url.startsWith('/mail') ? mails : smss).push(b); res.writeHead(200); res.end('{}'); }); }).listen(MP);
const srv = spawn('node', ['server.js'], { env: { ...process.env, PORT, DATA_DIR: dir, DEV_USER: 'dev', DEV_PASS: 'devpass-123', DEV_PATH: '/_s', MAIL_PROVIDER: 'resend', MAIL_API_KEY: 'k', MAIL_FROM: 'noreply@school.zm', MAIL_URL: 'http://localhost:' + MP + '/mail', SMS_PROVIDER: 'africastalking', AT_API_KEY: 'k', AT_USERNAME: 'u', SMS_URL: 'http://localhost:' + MP + '/sms' }, stdio: ['ignore', 'ignore', 'inherit'] });
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL:', m)); };
const wait = ms => new Promise(r => setTimeout(r, ms));
class U { constructor() { this.c = ''; } async call(m, p, body) { const h = { 'x-td': '1' }; if (this.c) h.cookie = this.c; if (body !== undefined) h['content-type'] = 'application/json'; const r = await fetch(B + p, { method: m, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) this.c = sc.split(';')[0]; const t = await r.text(); let j; try { j = JSON.parse(t); } catch (e) { j = t; } return { s: r.status, j }; } }
(async () => {
  await wait(900);
  const head = new U(), acc = new U(), proc = new U(), hod = new U(), t1 = new U(), t2 = new U(), tp = new U(), dv = new U(), anon = new U();
  let r = await head.call('POST', '/api/signup', { role: 'head', name: 'Head T', email: 'head@s.zm', password: 'password1', schoolName: 'Kitwe Demo Secondary' }); const code = r.j.schoolCode;
  r = await anon.call('GET', '/api/school/' + code); ok(r.j.adminDepartments.includes('Accounts') && r.j.adminDepartments.includes('Procurement'), 'school lists office sections');
  const su = (u, o) => u.call('POST', '/api/signup', { password: 'password1', schoolCode: code, ...o });
  ok((await su(acc, { role: 'staff', name: 'Acc Ant', email: 'acc@s.zm', department: 'Accounts' })).j.pending, 'accounts staff can sign up');
  ok((await su(proc, { role: 'staff', name: 'Pro Cure', email: 'proc@s.zm', department: 'Procurement' })).j.pending, 'procurement staff can sign up');
  r = await su(anon, { role: 'staff', name: 'Bad Sec', email: 'b@s.zm', department: 'Sciences' }); ok(r.s === 400, 'staff cannot pick an academic department');
  await su(hod, { role: 'hod', name: 'Hod Sci', email: 'hod@s.zm', department: 'Sciences' }); await su(t1, { role: 'teacher', name: 'Teacher One', email: 't1@s.zm', department: 'Sciences' }); await su(t2, { role: 'teacher', name: 'Teacher Two', email: 't2@s.zm', department: 'Languages' });
  r = await su(tp, { role: 'teacher', name: 'Phone Teacher', phone: '0977 123 456', department: 'Sciences' }); ok(r.j.pending, 'sign up with only a mobile number');
  r = await su(anon, { role: 'teacher', name: 'Dup Phone', phone: '+260977123456', department: 'Sciences' }); ok(r.s === 409, 'same number (any format) is a duplicate');
  r = await su(anon, { role: 'teacher', name: 'No Contact', department: 'Sciences' }); ok(r.s === 400, 'email or phone is required'); r = await su(anon, { role: 'teacher', name: 'Bad Phone', phone: '12', department: 'Sciences' }); ok(r.s === 400, 'bad phone rejected');
  for (const u of (await head.call('GET', '/api/staff')).j.filter(x => x.status === 'pending')) await head.call('POST', `/api/staff/${u.id}/approve`);
  for (const [u, id] of [[acc, 'acc@s.zm'], [proc, 'proc@s.zm'], [hod, 'hod@s.zm'], [t1, 't1@s.zm'], [t2, 't2@s.zm'], [tp, '+260 977 123 456']]) { r = await u.call('POST', '/api/login', { id, password: 'password1' }); ok(r.s === 200, 'login ' + id); }
  r = await tp.call('GET', '/api/me'); ok(r.j.phone === '+260977123456' && r.j.phoneVerified === false && r.j.smsAvailable === true, 'phone saved in international form, not yet verified');
  r = await anon.call('POST', '/api/login', { id: '0977123456', password: 'password1' }); ok(r.s === 200, 'login with local-format number');
  /* notices */
  r = await t1.call('POST', '/api/notices', { audience: 'all', body: 'x' }); ok(r.s === 403, 'teacher cannot post notices');
  mails.length = 0; r = await head.call('POST', '/api/notices', { audience: 'all', kind: 'comment', body: 'Staff meeting on Friday at 14:00.' }); ok(r.s === 200, 'head posts to all');
  await head.call('POST', '/api/notices', { audience: 'dept:Sciences', kind: 'reminder', body: 'Submit records of work by Monday.', due: '2026-12-01' });
  await head.call('POST', '/api/notices', { audience: 'role:staff', kind: 'reminder', body: 'Term budget due.', due: '2026-12-05' });
  await wait(400);
  ok((await t1.call('GET', '/api/notices')).j.inbox.length === 2, 'science teacher sees all + department notice'); ok((await t2.call('GET', '/api/notices')).j.inbox.length === 1, 'languages teacher sees only the all notice'); ok((await acc.call('GET', '/api/notices')).j.inbox.length === 2, 'accounts sees all + staff notice');
  const nid = (await t1.call('GET', '/api/notices')).j.inbox[0].id; ok((await t1.call('POST', `/api/notices/${nid}/read`)).s === 200, 'mark read'); ok((await t1.call('GET', '/api/notices')).j.inbox.find(n => n.id === nid).read === true, 'read flag saved');
  ok((await t2.call('POST', `/api/notices/${(await head.call('GET', '/api/notices')).j.sent.find(n => n.audience === 'dept:Sciences').id}/read`)).s === 403, 'cannot mark a notice meant for another department');
  ok(mails.some(m => /Staff meeting/.test(m)), 'email sent for a notice'); const sent = (await head.call('GET', '/api/notices')).j.sent; ok(sent.length === 3 && sent.some(n => n.reads === 1), 'head sees sent notices with read counts');
  /* office requests to the Head teacher */
  r = await acc.call('POST', '/api/requests', { type: 'requisition', title: 'Chalk and markers for Term 1', amount: 850, payload: { items: [{ item: 'Chalk', qty: 20, unit: 25 }], justification: 'Classrooms' } }); ok(r.s === 200 && r.j.status === 'submitted', 'accounts sends a requisition'); const rid = r.j.id;
  r = await t1.call('POST', '/api/requests', { type: 'memo', title: 'x', payload: {} }); ok(r.s === 403, 'teacher cannot send office requests');
  r = await hod.call('POST', '/api/requests', { type: 'budget', title: 'Sciences department budget', amount: 4200, payload: { rows: [] } }); ok(r.s === 200, 'HOD sends a budget request'); const bid = r.j.id;
  r = await proc.call('GET', '/api/requests/' + rid); ok(r.s === 403, 'other staff cannot open it'); r = await t1.call('GET', '/api/requests/' + rid); ok(r.s === 403, 'teacher cannot open it');
  r = await head.call('GET', '/api/requests/queue'); ok(r.j.waiting.length === 2, 'head sees both waiting');
  r = await head.call('POST', `/api/requests/${rid}/decide`, { decision: 'returned', comment: '' }); ok(r.s === 400, 'return needs a comment');
  r = await head.call('POST', `/api/requests/${rid}/decide`, { decision: 'returned', comment: 'Attach two quotations' }); ok(r.j.status === 'returned', 'head returns request');
  r = await acc.call('POST', '/api/requests', { type: 'requisition', title: 'Chalk and markers for Term 1', amount: 850, refId: rid, payload: { quotes: 2 } }); ok(r.j.version === 2, 'resubmission is version 2'); const rid2 = r.j.id;
  r = await acc.call('POST', `/api/requests/${rid2}/decide`, { decision: 'approved' }); ok(r.s === 403, 'staff cannot approve');
  r = await head.call('POST', `/api/requests/${rid2}/decide`, { decision: 'approved' }); ok(r.j.status === 'approved' && /^HDT-[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(r.j.head.code) && r.j.head.school === 'Kitwe Demo Secondary', 'head approves; stamp code and school name');
  r = await anon.call('GET', '/api/verify/' + r.j.head.code); ok(r.j.valid && r.j.school === 'Kitwe Demo Secondary' && r.j.kind === 'Head Teacher approval', 'public verification shows school');
  r = await acc.call('GET', '/api/requests/mine'); ok(r.j.length === 1 && r.j[0].status === 'approved', 'staff sees only the current version');
  /* forgot password and contact details */
  mails.length = 0; r = await anon.call('POST', '/api/forgot', { id: 't1@s.zm' }); ok(r.s === 200, 'forgot accepted'); await wait(300);
  const mcode = (mails.map(m => (JSON.parse(m).text.match(/code is (\d{6})/) || [])[1]).filter(Boolean))[0]; ok(!!mcode, 'reset code emailed');
  r = await anon.call('POST', '/api/reset', { id: 't1@s.zm', code: '000000', password: 'newpassword1' }); ok(r.s === 400, 'wrong code refused');
  r = await anon.call('POST', '/api/reset', { id: 't1@s.zm', code: mcode, password: 'newpassword1' }); ok(r.s === 200, 'reset with right code'); r = await anon.call('POST', '/api/reset', { id: 't1@s.zm', code: mcode, password: 'another12345' }); ok(r.s === 400, 'code works once');
  r = await t1.call('POST', '/api/login', { id: 't1@s.zm', password: 'newpassword1' }); ok(r.s === 200, 'login with new password'); r = await anon.call('POST', '/api/forgot', { id: 'nobody@s.zm' }); ok(r.s === 200 && /If an account matches/.test(r.j.message), 'no hint whether an account exists');
  const staffList = (await head.call('GET', '/api/staff')).j, t2id = staffList.find(x => x.email === 't2@s.zm').id;
  r = await hod.call('POST', `/api/staff/${t2id}/reset-password`); ok(r.s === 403, 'HOD cannot reset another department'); r = await head.call('POST', `/api/staff/${t2id}/reset-password`); ok(r.s === 200 && r.j.temporary.length === 10, 'head resets a password'); const temp = r.j.temporary;
  const t2b = new U(); r = await t2b.call('POST', '/api/login', { id: 't2@s.zm', password: temp }); ok(r.s === 200 && r.j.mustChange === true, 'temporary password forces a change');
  r = await t2b.call('POST', '/api/me/password', { old: temp, new: 'mychoice1234' }); ok(r.s === 200, 'password changed'); ok((await t2b.call('GET', '/api/me')).j.mustChange === false, 'change flag cleared');
  smss.length = 0; r = await tp.call('POST', '/api/me/contact', { phone: '0977123456', notifyEmail: false, notifySms: true }); ok(r.j.needsCode === true, 'phone needs verification code'); await wait(300);
  const scode = (smss.map(m => decodeURIComponent(m.replace(/\+/g, ' ')).match(/code is (\d{6})/)).filter(Boolean)[0] || [])[1]; ok(!!scode, 'verification SMS sent');
  r = await tp.call('POST', '/api/me/phone/verify', { code: '111111' }); ok(r.s === 400, 'wrong SMS code refused'); r = await tp.call('POST', '/api/me/phone/verify', { code: scode }); ok(r.s === 200, 'number verified'); ok((await tp.call('GET', '/api/me')).j.phoneVerified === true, 'verified flag set');
  smss.length = 0; await head.call('POST', '/api/notices', { audience: 'user:' + staffList.find(x => x.name === 'Phone Teacher').id, kind: 'reminder', body: 'Please submit your scheme of work.' }); await wait(400); ok(smss.some(m => /scheme/.test(decodeURIComponent(m.replace(/\+/g, ' ')))), 'SMS reminder sent to a verified number');
  /* digest */
  await hod.call('POST', '/api/submissions', { type: 'test', refId: 'a1', title: 'Test 1', payload: {} }); const sub = (await t1.call('GET', '/api/submissions/mine')).j; ok(sub.length === 0, 'teacher has no submissions yet');
  const ts = await t1.call('POST', '/api/submissions', { type: 'test', refId: 'a9', title: 'Test 9', payload: {} }); await hod.call('POST', `/api/submissions/${ts.j.id}/check`, { decision: 'returned', comment: 'Add guide' });
  await dv.call('POST', '/_s/api/login', { user: 'dev', pass: 'devpass-123' }); mails.length = 0; r = await dv.call('POST', '/_s/api/digest'); await wait(400); ok(r.j.sent >= 1 && mails.some(m => /Returned for correction: Test 9/.test(m)), 'daily digest emails returned documents');
  /* subscriptions */
  const sid = (await dv.call('GET', '/_s/api/billing')).j.schools[0].id; r = await dv.call('GET', '/_s/api/billing'); ok(r.j.prices.monthly.amount === 1.8 && r.j.prices.monthly.currency === 'USD' && r.j.prices.yearly.currency === 'ZMW', 'default prices set');
  r = await t1.call('GET', '/api/billing'); ok(r.j.entitled && r.j.via === 'pilot', 'new school starts on a free pilot');
  r = await dv.call('POST', '/_s/api/billing/schools/' + sid, { mode: 'users', pilotUntil: '2020-01-01', coveredUntil: '' }); ok(r.s === 200, 'developer ends the pilot');
  r = await t1.call('GET', '/api/billing'); ok(!r.j.entitled && r.j.via === 'none', 'user is no longer covered'); r = await t1.call('GET', '/api/state'); ok(r.s === 200, 'reading still works');
  r = await t1.call('PUT', '/api/state', { rev: 0, data: { classes: [] } }); ok(r.s === 402 && r.j.billing === true, 'saving is blocked with 402'); r = await t1.call('POST', '/api/me/password', { old: 'newpassword1', new: 'newpassword2x' }); ok(r.s === 200, 'password change stays free');
  r = await t1.call('POST', '/api/billing/pay', { plan: 'monthly', method: 'mtn', reference: 'MP1234567' }); ok(r.s === 200, 'payment claim sent'); r = await t1.call('POST', '/api/billing/pay', { plan: 'weekly', reference: 'MP1234567' }); ok(r.s === 400, 'bad plan refused');
  r = await dv.call('GET', '/_s/api/billing'); const pay = r.j.payments[0]; ok(pay && pay.school === 'Kitwe Demo Secondary' && pay.reference === 'MP1234567', 'developer sees the pending payment');
  r = await dv.call('POST', `/_s/api/billing/payments/${pay.id}/confirm`); ok(r.s === 200 && r.j.until > new Date().toISOString().slice(0, 10), 'developer confirms payment'); r = await t1.call('GET', '/api/billing'); ok(r.j.entitled && r.j.via === 'subscription', 'user is covered after payment'); r = await t1.call('PUT', '/api/state', { rev: 0, data: { classes: [] } }); ok(r.s === 200, 'saving works again');
  r = await t2b.call('POST', '/api/submissions', { type: 'test', refId: 'z', title: 'Blocked', payload: {} }); ok(r.s === 402, 'other unpaid user still blocked');
  r = await dv.call('POST', '/_s/api/billing/schools/' + sid, { mode: 'sponsored', pilotUntil: '', coveredUntil: '2999-12-31' }); r = await t2b.call('POST', '/api/submissions', { type: 'test', refId: 'z', title: 'Allowed', payload: {} }); ok(r.s === 200, 'sponsored school covers everyone');
  r = await dv.call('POST', '/_s/api/billing/prices', { monthly: 2, yearly: 20, monthlyCur: 'USD', yearlyCur: 'ZMW', instructions: 'MTN 0977 000 000' }); ok(r.j.monthly.amount === 2, 'developer changes prices'); r = await t1.call('GET', '/api/billing'); ok(r.j.prices.instructions.includes('MTN'), 'users see payment instructions');
  r = await dv.call('POST', '/_s/api/billing/prices', { monthly: 0, yearly: 5 }); ok(r.s === 400, 'zero price refused'); r = await t1.call('GET', '/_s/api/billing'); ok(r.s === 401, 'users cannot reach developer billing');
  console.log(`\n${pass} passed, ${fail} failed`); srv.kill(); mock.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); srv.kill(); mock.close(); process.exit(1); });
