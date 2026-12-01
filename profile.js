/* Prompts shown inside the app: add a mobile number, and set a new password after a reset. Needs data.js and net.js. */
function modal(html) {
  const old = document.querySelector('#modal'); if (old) old.remove();
  const m = document.createElement('div'); m.id = 'modal'; m.className = 'modal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.innerHTML = `<div class="modal-box">${html}</div>`; document.body.appendChild(m);
  const f = m.querySelector('input,select'); if (f) f.focus(); return m;
}
const closeModal = () => { const m = document.querySelector('#modal'); if (m) m.remove(); };
function forcePassword() {
  modal(`<h2>Choose a new password</h2><p class="muted">Your password was reset. Please choose your own password now.</p><form class="form" id="mf"><label>Temporary password<input type="password" name="old" autocomplete="current-password" required></label><label>New password (8 or more characters)<input type="password" name="nw" minlength="8" autocomplete="new-password" required></label><p class="err" id="me" role="alert"></p><button class="btn btn-solid">Save new password</button></form>`);
  $('#mf').addEventListener('submit', async e => { e.preventDefault(); try { await API('POST', '/api/me/password', { old: e.target.old.value, new: e.target.nw.value }); closeModal(); toast('Password changed'); } catch (x) { $('#me').textContent = x.message; } });
}
function phonePrompt(me) {
  const skip = +localStorage.getItem('td-phone-skip') || 0; if (skip > Date.now()) return;
  const needEmail = !me.email;
  modal(`<h2>Add your mobile number</h2><p class="muted">We use it to send you codes and reminders, and so you can sign in or reset your password with it.${needEmail ? ' You can also add an email.' : ''}</p>
  <form class="form" id="pf"><label>Mobile number<input type="tel" name="phone" autocomplete="tel" placeholder="0977 123 456" value="${esc(me.phone || '')}" required></label>
  ${needEmail ? '<label>Email (optional)<input type="email" name="email" autocomplete="email"></label>' : ''}
  <label class="item"><span>Send me reminders by email</span><input type="checkbox" name="ne" ${me.notifyEmail !== false ? 'checked' : ''} style="width:auto"></label>
  <label class="item"><span>Send urgent reminders by SMS</span><input type="checkbox" name="ns" ${me.notifySms ? 'checked' : ''} style="width:auto"></label>
  <p class="err" id="pe" role="alert"></p><button class="btn btn-solid">Save and send code</button><button class="btn btn-outline" type="button" id="skip">Not now</button></form>
  <form class="form" id="cf" hidden><label>6-digit code from the SMS<input name="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code" required></label><p class="err" id="ce" role="alert"></p><button class="btn btn-solid">Verify number</button></form>`);
  $('#skip').onclick = () => { localStorage.setItem('td-phone-skip', String(Date.now() + 3 * 864e5)); closeModal(); };
  $('#pf').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    try { const r = await API('POST', '/api/me/contact', { phone: f.phone.value, email: f.email ? f.email.value || me.email : me.email, notifyEmail: f.ne.checked, notifySms: f.ns.checked });
      if (r.needsCode) { $('#pf').hidden = true; $('#cf').hidden = false; } else { closeModal(); toast(r.smsAvailable ? 'Saved' : 'Number saved. Verification by SMS is not switched on yet.'); localStorage.setItem('td-phone-skip', String(Date.now() + 7 * 864e5)); }
      const s = JSON.parse(localStorage.getItem('td-session') || '{}'); s.phone = f.phone.value; localStorage.setItem('td-session', JSON.stringify(s));
    } catch (x) { $('#pe').textContent = x.message; }
  });
  $('#cf').addEventListener('submit', async e => { e.preventDefault(); try { await API('POST', '/api/me/phone/verify', { code: e.target.code.value }); closeModal(); toast('Mobile number verified'); const s = JSON.parse(localStorage.getItem('td-session') || '{}'); s.phoneVerified = true; localStorage.setItem('td-session', JSON.stringify(s)); } catch (x) { $('#ce').textContent = x.message; } });
}
function profilePrompts(me) { if (!me) return; if (me.mustChange) forcePassword(); else if (!me.phoneVerified) phonePrompt(me); }
