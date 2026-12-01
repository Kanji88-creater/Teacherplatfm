/* Run: node test-views.js  Opens every page as every role against the real server and reports script errors or broken text. */
const { spawn } = require('child_process'), os = require('os'), fs = require('fs'), path = require('path'), vm = require('vm');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-')), PORT = 4500 + Math.floor(Math.random() * 90), B = 'http://localhost:' + PORT;
const srv = spawn('node', ['server.js'], { env: { ...process.env, PORT, DATA_DIR: dir }, stdio: ['ignore', 'ignore', 'inherit'] });
const call = async (cookie, m, p, body) => { const r = await fetch(B + p, { method: m, headers: { 'x-td': '1', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); return { s: r.status, j: await r.json().catch(() => ({})), c: sc ? sc.split(';')[0] : cookie }; };
const mk = () => ({ innerHTML: '', textContent: '', value: '', style: {}, hidden: false, checked: true, dataset: {}, classList: { add() {}, remove() {}, contains: () => false }, setAttribute() {}, addEventListener() {}, remove() {}, focus() {}, querySelector: () => mk(), appendChild() {}, onclick: null });
const pages = fs.readdirSync('public').filter(f => f.endsWith('.html')).map(f => f.replace('.html', ''));
let bad = 0, checked = 0;
(async () => {
  await new Promise(r => setTimeout(r, 900));
  let r = await call('', 'POST', '/api/signup', { role: 'head', name: 'Head T', email: 'h@x.zm', password: 'password1', schoolName: 'View Test School' }); const hc = r.c, code = r.j.schoolCode;
  const mkU = (role, name, email, department) => call('', 'POST', '/api/signup', { role, name, email, password: 'password1', schoolCode: code, department });
  await mkU('dht', 'Dee Haitch', 'd@x.zm'); await mkU('hod', 'Hod Sci', 'o@x.zm', 'Sciences'); await mkU('teacher', 'Tee Cher', 't@x.zm', 'Sciences'); await mkU('staff', 'Ac Count', 'a@x.zm', 'Accounts');
  for (const u of (await call(hc, 'GET', '/api/staff')).j.filter(x => x.status === 'pending')) await call(hc, 'POST', `/api/staff/${u.id}/approve`);
  for (const [email, role] of [['h@x.zm', 'head'], ['d@x.zm', 'dht'], ['o@x.zm', 'hod'], ['t@x.zm', 'teacher'], ['a@x.zm', 'staff']]) {
    const lg = await call('', 'POST', '/api/login', { id: email, password: 'password1' }), cookie = lg.c;
    for (const page of pages) {
      if (['index', 'reset', 'verify', 'privacy'].includes(page)) continue;
      const html = fs.readFileSync(`public/${page}.html`, 'utf8'), scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]), dp = (html.match(/data-page="([^"]+)"/) || [])[1] || (page === 'dashboard' ? 'home' : page);
      const els = {}, nav = [], store = { 'td-session': JSON.stringify(lg.j), 'td-phone-skip': String(Date.now() + 9e9) };
      const ctx = { navigator: { onLine: true }, document: { body: { dataset: { page: dp }, appendChild() {} }, querySelector: s => els[s] || (els[s] = mk()), querySelectorAll: () => [], addEventListener() {}, createElement: () => mk(), getElementById: () => mk() },
        localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } }, Object, location: { search: '', hash: '', replace(u) { nav.push(u); }, reload() {}, protocol: 'http:', origin: B, set href(v) { nav.push(v); } },
        scrollY: 0, scrollTo() {}, addEventListener() {}, confirm: () => true, setTimeout, clearTimeout, setInterval() {}, URLSearchParams, TextEncoder, Blob, URL, console, FormData, Notification: undefined, fetch: (u, o = {}) => fetch(B + u, { ...o, headers: { ...(o.headers || {}), cookie } }), indexedDB: undefined };
      ctx.window = ctx; vm.createContext(ctx); checked++;
      try { scripts.filter(s => fs.existsSync('public/' + s) && s.endsWith('.js')).forEach(s => vm.runInContext(fs.readFileSync('public/' + s, 'utf8'), ctx)); await new Promise(r => setTimeout(r, 450)); if (page !== 'dashboard') { try { await vm.runInContext(`(X.after['${dp}']||(()=>{}))()`, ctx); } catch (e) {} await new Promise(r => setTimeout(r, 250)); } }
      catch (e) { bad++; console.log(`ERROR ${role.padEnd(7)} ${page}: ${e.message}`); continue; }
      const out = Object.values(els).map(e => (e.innerHTML || '') + (e.textContent || '')).join(' '), m = out.match(/undefined|NaN|\[object|\$\{/);
      if (m && !nav.length) { bad++; console.log(`TEXT  ${role.padEnd(7)} ${page}: ...${out.slice(Math.max(0, m.index - 50), m.index + 40).replace(/\s+/g, ' ')}`); }
    }
  }
  console.log(`\nchecked ${checked} page loads, ${bad} problem(s)`); srv.kill(); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); srv.kill(); process.exit(1); });
