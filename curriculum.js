/* Zambian curriculum: the 2013 curriculum and the 2023 Zambia Education Curriculum Framework (ZECF), ECE to A level.
   Lesson plans must match the class subject and the scheme of work. Needs zambia.js and extra.js; load before tools.js. */

LEVELS.ece = 'Early Childhood Education (ECE)'; LEVELS.alevel = 'Advanced Secondary, A level (Forms 5-6)';
const CUR_LABEL = { '2013': '2013 curriculum', '2023': '2023 curriculum (competence-based)' };
const G = (id, label, stage, cur) => ({ id, label, stage, cur });
const GRADES = [
  G('ece', 'Early Childhood Education (ECE)', 'ece', ['2023']),
  ...[1, 2, 3, 4, 5, 6].map(n => G('g' + n, 'Grade ' + n, 'primary', ['2013', '2023'])), G('g7', 'Grade 7 (2013 curriculum only)', 'primary', ['2013']),
  G('g8', 'Grade 8 (junior secondary, 2013)', 'junior', ['2013']), G('g9', 'Grade 9 (junior secondary, 2013)', 'junior', ['2013']),
  G('g10', 'Grade 10 (senior secondary, 2013)', 'senior', ['2013']), G('g11', 'Grade 11 (senior secondary, 2013)', 'senior', ['2013']), G('g12', 'Grade 12 (senior secondary, 2013)', 'senior', ['2013']),
  ...[1, 2, 3, 4].map(n => G('f' + n, 'Form ' + n + ' (secondary, 2023)', 'senior', ['2023'])),
  G('f5', 'Form 5 (A level, 2023)', 'alevel', ['2023']), G('f6', 'Form 6 (A level, 2023)', 'alevel', ['2023'])
];
const gradeById = id => GRADES.find(g => g.id === id);
/* Year the 2023 curriculum reaches each grade. 2025 and 2026 are from Ministry announcements; later years follow the same learners moving up and must be confirmed in CDC/ECZ circulars. */
const NEW_FROM2 = { ece: 2025, g1: 2025, g2: 2026, g3: 2027, g4: 2026, g5: 2027, g6: 2028, f1: 2025, f2: 2026, f3: 2027, f4: 2028, f5: 2029, f6: 2030 };
function suggestCurriculum(id, year) {
  year = year || new Date().getFullYear(); const g = gradeById(id); if (!g) return '2013';
  if (!g.cur.includes('2013')) return '2023'; if (!g.cur.includes('2023')) return '2013'; return NEW_FROM2[id] && year >= NEW_FROM2[id] ? '2023' : '2013';
}
function gradeFromName(name) {
  const n = String(name || ''); let m = n.match(/form\s*(\d)/i); if (m && +m[1] >= 1 && +m[1] <= 6) return 'f' + m[1];
  m = n.match(/grade\s*(\d{1,2})/i); if (m && +m[1] >= 1 && +m[1] <= 12) return 'g' + m[1]; return /\bece\b|early childhood/i.test(n) ? 'ece' : '';
}
const LEARNING_AREAS_2023_UPPER_PRIMARY = ['English language / Sign language', 'Zambian language', 'Mathematics', 'Science', 'Social Studies'];
function ensureCurriculum() {
  S.classes.forEach(c => {
    if (!c.grade) c.grade = gradeFromName(c.name);
    if (!c.curriculum) c.curriculum = suggestCurriculum(c.grade);
    if (!c.subject) c.subject = SUBJECTS.concat(LEARNING_AREAS_2023_UPPER_PRIMARY).find(s => new RegExp('\\b' + s.split(' / ')[0].replace(/[()]/g, '') + '\\b', 'i').test(c.name)) || '';
  });
}
ensureCurriculum();

/* ---- schemes of work for a class ---- */
const normTxt = s => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
function schemeGradeKey(s) { const g = String(s.grade || '').toLowerCase(); let m = g.match(/form\s*(\d)/); if (m) return 'f' + m[1]; m = g.match(/(\d{1,2})/); return m ? 'g' + m[1] : ''; }
const schemesFor = c => allSchemes().filter(s => (!c.grade || !schemeGradeKey(s) || schemeGradeKey(s) === c.grade) && (!c.subject || !s.subject || normTxt(s.subject).includes(normTxt(c.subject)) || normTxt(c.subject).includes(normTxt(s.subject))));
const schemeRows = c => schemesFor(c).flatMap(s => (s.rows || []).map(r => ({ ...r, scheme: s })));
function matchRow(c, topic) { const t = normTxt(topic); if (!t) return null; return schemeRows(c).find(r => { const x = normTxt(r.topic); return x && (x === t || x.includes(t) || t.includes(x)); }) || null; }

/* ---- does a lesson plan follow the subject, scheme and curriculum? ---- */
function checkPlan(p) {
  const c = S.classes.find(x => x.id === p.classId) || {}, ok = [], issues = []; ensureCurriculum();
  if (c.subject) { if (normTxt(p.subject) === normTxt(c.subject)) ok.push('Subject matches the class: ' + c.subject + '.'); else issues.push('The subject "' + (p.subject || '') + '" is not the subject of this class (' + c.subject + ').'); } else issues.push('This class has no subject set. Set it on the Learners page.');
  if (!schemesFor(c).length) issues.push('No scheme of work is loaded for this grade and subject. Ask your HOD for it or add one under Schemes of work.');
  else { const r = matchRow(c, p.title); if (r) ok.push('The topic is in the scheme of work (' + r.scheme.title + ', week ' + r.week + ').'); else issues.push(p.offScheme ? 'Topic is outside the scheme of work. Reason given: ' + (p.offReason || 'none') : 'The topic is not in the scheme of work for this grade and subject.'); }
  if (!String(p.outcomes || '').trim()) issues.push('Learning outcomes are missing.');
  if ((p.curriculum || c.curriculum) === '2023') { if (!String(p.competence || '').trim()) issues.push('The 2023 curriculum is competence-based: state the competence learners will show.'); if (!String(p.sba || '').trim()) issues.push('State how the competence will be assessed (school-based assessment).'); }
  return { ok, issues, curriculum: p.curriculum || c.curriculum || '' };
}
const alignHtml = p => { const r = checkPlan(p); return `<section class="card noprint"><h2>Curriculum check</h2><p class="chip ${r.issues.length ? 'watch' : 'ready'}">${r.curriculum ? esc(CUR_LABEL[r.curriculum]) : 'Curriculum not set'}</p>${r.ok.map(t => `<p class="chip ready">${esc(t)}</p>`).join('')}${r.issues.map(t => `<p class="chip support">${esc(t)}</p>`).join('')}</section>`; };

/* ---- teaching aids: cheapest and most inclusive first; costly and technology items only when the school has them ---- */
const RES = [['lab', 'Science laboratory and apparatus'], ['library', 'Library or class readers'], ['charts', 'Printed wall charts and posters'], ['arts', 'Musical instruments and art kits'], ['calc', 'Calculators'], ['devices', 'Phones, tablets or laptops'], ['computers', 'Computer room'], ['projector', 'Projector or smart board'], ['internet', 'Internet or data bundles'], ['radio', 'Radio or audio player']];
AIDS.push(
  A('Projector or smart board with a laptop', 4, 'all', 'Show diagrams, captioned videos and worked examples to the whole class.', 'Describe what is shown; use captions and large, high-contrast text.'),
  A('Tablets or laptops with an offline learning library such as Kolibri', 4, 'all', 'Let groups practise and revise at their own pace without internet.', 'Use text size, speech and captions settings; share a device in mixed-ability pairs.'),
  A('Zambia Learning Passport lessons', 4, 'all', 'Use the national digital lessons for revision and extension.', 'Choose lessons with captions or audio where available.'),
  A('PhET interactive simulations', 4, 'science maths', 'Let learners change variables and see results, for example forces, circuits and graphs.', 'Pair with a spoken description and a hands-on model for learners who cannot see the screen.'),
  A('Captioned educational videos', 4, 'all', 'Short clips to introduce or revise an idea.', 'Switch captions on; give a written summary.'),
  A('Phone camera or voice recorder', 4, 'all', 'Record experiments, speeches and group work for feedback.', 'Lets learners show learning by speaking or filming instead of writing.'),
  A('Interactive quiz tools (for example Kahoot) on phones or a projector', 4, 'all', 'Quick checks of understanding that include every learner.', 'Allow extra time and read questions aloud.')
);
const AID_NEED = [[/laborat/i, 'lab'], [/library/i, 'library'], [/wall charts/i, 'charts'], [/musical|art materials/i, 'arts'], [/calculator/i, 'calc'], [/radio|audio/i, 'radio'], [/computers and offline/i, 'computers'], [/projector|smart board/i, 'projector'], [/learning library|kolibri/i, 'computers'], [/learning passport|quiz|internet/i, 'internet'], [/video|simulation|camera|recorder|phet/i, 'devices']];
const aidNeed = a => { const m = AID_NEED.find(([re]) => re.test(a.n)); return m ? m[1] : a.t >= 4 ? 'devices' : a.t === 3 ? 'lab' : null; };
const _origSuggest = suggestAids;
suggestAids = function (subject, topic, avail) { const have = avail || (S.settings && S.settings.resources) || []; return _origSuggest(subject, topic).filter(a => { const n = aidNeed(a); return !n || have.includes(n); }); };

/* ---- class form: grade, subject and curriculum ---- */
const subjList2 = `<datalist id="subjList2">${SUBJECTS.concat(LEARNING_AREAS_2023_UPPER_PRIMARY).map(s => `<option value="${esc(s)}">`).join('')}</datalist>`;
function classExtra(c) {
  c = c || {};
  return `<label>Grade or form<select name="grade" id="gradeSel"><option value="">Choose</option>${GRADES.map(g => `<option value="${g.id}"${g.id === c.grade ? ' selected' : ''}>${esc(g.label)}</option>`).join('')}</select></label>
  ${fld('Subject taught to this class', 'subject', c.subject || '', 'text', 'list="subjList2" placeholder="e.g. Physics"')}${subjList2}
  <label>Curriculum this class follows<select name="curriculum" id="curSel">${Object.entries(CUR_LABEL).map(([k, v]) => `<option value="${k}"${k === (c.curriculum || '') ? ' selected' : ''}>${v}</option>`).join('')}</select></label><p class="muted" id="curNote">The 2023 curriculum reaches grades in stages. See Curriculum guide.</p>`;
}
const _learners = X.views.learners;
X.views.learners = id => { ensureCurriculum(); let h = _learners(id); const c = cls();
  h = h.replace(/(<label>Class name<input[^>]*><\/label>)/, '$1' + classExtra({ curriculum: suggestCurriculum('', 0) && '' }).replace(/\$/g, '$$$$'));
  if (c) h = h.replace('data-form="classedit">', 'data-form="classedit">' + classExtra(c).replace(/\$/g, '$$$$'));
  return h; };
const applyClassFields = (c, f) => { if (f.grade && f.grade.value) { c.grade = f.grade.value; const g = gradeById(c.grade); if (g) c.level = g.stage; } if (f.subject) c.subject = f.subject.value.trim(); c.curriculum = (f.curriculum && f.curriculum.value) || suggestCurriculum(c.grade); };
const _cn = X.forms.classnew, _ce = X.forms.classedit;
X.forms.classnew = f => { _cn(f); applyClassFields(cls(), f); };
X.forms.classedit = f => { _ce(f); applyClassFields(cls(), f); };
const _chg2 = X.change;
X.change = e => {
  if (_chg2) _chg2(e); const t = e.target;
  if (t.id === 'gradeSel') { const cs = document.querySelector('#curSel'), g = gradeById(t.value), want = suggestCurriculum(t.value), n = document.querySelector('#curNote'); if (cs) cs.value = want; if (n && g) n.textContent = g.cur.length === 1 ? 'This grade belongs to the ' + CUR_LABEL[g.cur[0]] + ' structure.' : 'Both curricula exist for this grade. Using the ' + CUR_LABEL[want] + ' for ' + new Date().getFullYear() + '. Change it if your school was told otherwise.'; }
  if (t.id === 'schemeTopic') fillFromScheme(t.value);
};

/* ---- lesson plan form that follows the scheme and curriculum ---- */
PLAN_KEYS.push('competence', 'sba', 'curriculum', 'week', 'offReason');
let _rows = [];
function fillFromScheme(i) {
  const r = _rows[+i], f = planForm(); if (!r || !f) return;
  f.title.value = r.topic || ''; if (f.outcomes && r.outcomes) f.outcomes.value = r.outcomes; if (r.aids && f.aids) f.aids.value = r.aids; if (r.assess && f.evaluation) f.evaluation.value = r.assess; if (f.week) f.week.value = r.week || ''; if (f.refs && r.refs) f.refs.value = r.refs;
}
X.views['plan-new'] = () => {
  const c = cls(); if (!c) return head('Lesson plan') + noClass(); ensureCurriculum();
  const id = qs('id'), p = id ? S.plans.find(x => x.id === id) : null, sc = qs('scheme') ? findScheme(qs('scheme')) : null, row = sc ? (sc.rows || []).find(r => String(r.week) === qs('week')) : null;
  const v = p || (row ? { title: row.topic, subject: sc.subject, outcomes: row.outcomes, aids: row.aids, evaluation: row.assess, refs: row.refs || '', week: row.week } : {}), cur = v.curriculum || c.curriculum || '2013';
  _rows = schemeRows(c); const have = S.settings.resources || [];
  return head(p ? 'Edit lesson plan' : 'Lesson plan') + `<p class="chip ${c.subject ? 'ready' : 'watch'}">${esc(c.name)} · ${c.subject ? esc(c.subject) : 'subject not set'} · ${esc(CUR_LABEL[cur])}</p>
  <section class="card"><form class="form" data-form="plan2" id="planForm">
  <input type="hidden" name="planId" value="${p ? p.id : ''}"><input type="hidden" name="curriculum" value="${cur}"><input type="hidden" name="week" value="${esc(v.week || '')}">
  ${fld('Subject (fixed to this class)', 'subject', c.subject || v.subject || '', 'text', c.subject ? 'readonly' : 'list="subjList" required')}<datalist id="subjList">${SUBJECTS.map(s => `<option value="${esc(s)}">`).join('')}</datalist>
  ${_rows.length ? `<label>Topic from the scheme of work (recommended)<select id="schemeTopic"><option value="">Choose a topic</option>${_rows.map((r, i) => `<option value="${i}">Week ${esc(r.week)}: ${esc(r.topic)}</option>`).join('')}</select></label>` : '<p class="chip watch">No scheme of work is loaded for this grade and subject, so the topic cannot be checked. Add one under Schemes of work.</p>'}
  ${fld('Class', 'grade', v.grade || c.name)}${fld('Date', 'date', v.date || iso(new Date()), 'date', 'required')}${fld('Duration (minutes)', 'duration', v.duration || 40, 'number', 'min="10"')}
  ${fld('Topic', 'title', v.title || '', 'text', 'required')}${fld('Sub-topic', 'subtopic', v.subtopic || '')}
  ${area('Rationale (why this lesson matters to learners)', 'rationale', v.rationale)}
  ${area(cur === '2023' ? 'Learning outcomes: what learners will be able to do' : 'Specific outcomes: by the end of the lesson learners should be able to...', 'outcomes', v.outcomes)}
  ${cur === '2023' ? area('Competence learners will show (2023 curriculum)', 'competence', v.competence, 2) + area('How the competence will be assessed (school-based assessment task and criteria)', 'sba', v.sba, 2) : '<input type="hidden" name="competence" value=""><input type="hidden" name="sba" value="">'}
  ${area('Prerequisite knowledge', 'prior', v.prior, 2)}
  <fieldset class="card"><legend><b>Resources my school has</b></legend><p class="muted">Cheap, local and inclusive aids are always suggested. Tick what you have to also see costly or technology aids.</p>${RES.map(([k, t]) => `<label class="item"><span>${t}</span><input type="checkbox" name="res" value="${k}"${have.includes(k) ? ' checked' : ''} style="width:auto"></label>`).join('')}</fieldset>
  ${area('Teaching and learning aids', 'aids', v.aids)}
  <div class="btns"><button type="button" class="btn btn-outline btn-sm" data-act="suggestAids">Suggest aids, cheapest first</button><button type="button" class="btn btn-outline btn-sm" data-act="planRefs">Add my uploaded materials</button></div><div id="aidList" class="stack"></div>
  ${area('References (books, past papers)', 'refs', v.refs, 2)}${area('Introduction', 'intro', v.intro)}${area('Development (steps and timing)', 'development', v.development, 5)}${area('Conclusion', 'conclusion', v.conclusion)}${area('Evaluation (how you will check learning)', 'evaluation', v.evaluation)}
  ${area('Inclusion: adaptations for learners of all abilities and disabilities', 'inclusion', v.inclusion, 6)}
  <div class="btns"><button type="button" class="btn btn-outline btn-sm" data-act="suggestIncl">Suggest inclusive adaptations</button><a class="btn btn-outline btn-sm" href="assistant.html">Draft with AI assistant</a></div>
  <label class="item"><span>This topic is not in the scheme of work (my HOD agreed)</span><input type="checkbox" name="offScheme" ${v.offScheme ? 'checked' : ''} style="width:auto"></label>${fld('Reason, if outside the scheme', 'offReason', v.offReason || '')}
  ${sel('Status', 'status', [['draft', 'Draft'], ['ready', 'Ready']], v.status || 'draft')}
  <button class="btn btn-solid">Save lesson plan</button></form></section><a class="btn btn-outline" href="plans.html">Back to lesson plans</a>`;
};
const checkedRes = f => [...f.querySelectorAll('input[name=res]:checked')].map(i => i.value);
X.acts.suggestAids = () => { const f = planForm(); S.settings.resources = checkedRes(f); save(); $('#aidList').innerHTML = aidsHtml(suggestAids(f.subject.value, f.title.value + ' ' + f.outcomes.value, S.settings.resources)); };
X.forms.plan2 = f => {
  const c = cls(), d = {}; PLAN_KEYS.forEach(k => { d[k] = f[k] ? String(f[k].value).trim() : ''; }); d.offScheme = !!(f.offScheme && f.offScheme.checked); d.objectives = d.outcomes; d.activities = d.development; d.curriculum = d.curriculum || c.curriculum;
  if (c.subject && normTxt(d.subject) !== normTxt(c.subject)) { toast('The lesson plan must be for the class subject: ' + c.subject); throw new Error('subject'); }
  if (schemesFor(c).length && !matchRow(c, d.title) && !d.offScheme) { toast('This topic is not in the scheme of work. Choose a scheme topic, or tick that your HOD agreed and give a reason.'); throw new Error('scheme'); }
  if (d.offScheme && !d.offReason) { toast('Give the reason this topic is outside the scheme'); throw new Error('reason'); }
  S.settings.resources = checkedRes(f); const m = matchRow(c, d.title); if (m) d.schemeRef = m.scheme.id;
  if (f.planId.value) Object.assign(S.plans.find(x => x.id === f.planId.value), d); else S.plans.push({ id: uid(), classId: c.id, remarks: '', ...d });
};
const _pv = X.views['plan-view'];
X.views['plan-view'] = id => { const h = _pv(id), p = S.plans.find(x => x.id === id); if (!p) return h;
  const extra = (p.competence ? `<h3>Competence (2023 curriculum)</h3><p>${esc(p.competence).replace(/\n/g, '<br>')}</p>` : '') + (p.sba ? `<h3>School-based assessment</h3><p>${esc(p.sba).replace(/\n/g, '<br>')}</p>` : '');
  return h.replace('</article>', extra + '</article>') + alignHtml(p); };

/* ---- curriculum guide ---- */
X.views.curriculum = () => { ensureCurriculum();
  const rows = S.classes.map(c => [esc(c.name), c.grade ? esc((gradeById(c.grade) || {}).label || c.grade) : 'not set', esc(c.subject || 'not set'), esc(CUR_LABEL[c.curriculum] || '')]);
  return head('Curriculum guide') + `<section class="card"><h2>Two curricula run side by side</h2>
  <p>The 2023 Zambia Education Curriculum Framework replaces the 2013 framework and is being introduced in stages. The system changes from the older 4-7-5-4 pattern to <b>3-6-4-2</b>: Early Childhood Education, Primary Grades 1 to 6, Secondary Forms 1 to 4, and two years of Advanced Secondary (A level). Secondary grades become Forms, Grade 7 is phased out, and the junior secondary leaving examination is discontinued. Teaching is competence-based, with more school-based assessment.</p>
  <div class="tblwrap"><table class="tbl"><thead><tr><th>Year</th><th>2023 curriculum starts at</th></tr></thead><tbody><tr><td>2025</td><td>ECE Level 1, Grade 1, Form 1</td></tr><tr><td>2026</td><td>Grade 2 and Form 2 (those learners move up), and Grade 4</td></tr><tr><td>2027 to 2030</td><td>Continues as these learners move up (projected: Grades 3, 5, 6, Forms 3 to 6). Confirm each year in CDC and ECZ circulars.</td></tr><tr><td>2028</td><td>Last examinations on the 2013 curriculum: Grade 6 and Grade 7 at primary, and Form 4 and Grade 12 at secondary.</td></tr></tbody></table></div></section>
  <section class="card"><h2>What this means for your planning</h2><p>Every class in this app has a grade, a subject and a curriculum. Lesson plans must match the class subject and be taken from the scheme of work. For 2023 classes the plan also states the competence learners will show and how it will be assessed. For 2013 classes it uses specific outcomes as before.</p>
  <p class="muted">Sources: Ministry of Education announcements on phasing, and ECZ communication on the 2023 framework. Older grade information (Grades 1 to 12) has been kept for classes still on the 2013 curriculum.</p></section>
  <section><h2>My classes</h2>${rows.length ? `<div class="tblwrap"><table class="tbl"><thead><tr><th>Class</th><th>Grade</th><th>Subject</th><th>Curriculum</th></tr></thead><tbody>${rows.map(r => `<tr>${r.map(x => `<td>${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="muted">No classes yet.</p>'}<a class="btn btn-outline" href="learners.html">Set grade and subject</a></section>`;
};
