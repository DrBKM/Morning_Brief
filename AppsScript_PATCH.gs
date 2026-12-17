/* =====================================================================
 * Morning Brief — Apps Script changes (17 Dec 2026)
 * Paste into your Apps Script project (MorningBrief.gs), then:
 * Deploy ▸ Manage deployments ▸ ✏️ Edit ▸ Version: New version ▸ Deploy
 * (the web-app URL stays the same).
 * ===================================================================== */

/* ---- STEP 1. In doGet(), in the GitHub-Action block, right below
 *      try { res.applied = readApplied_(); } catch (err) { res.applied = []; }
 * add: */
    try { res.jobmarks = readJobMarks_(); } catch (err) { res.jobmarks = { h: [], r: [] }; }

/* ---- STEP 2. In doGet(), in the web-page (jkey) block, right below
 *      try { out.applied = readApplied_(); } catch (err) { out.appliedError = ... }
 * add: */
    try { out.jobmarks = readJobMarks_(); } catch (err) { out.jobmarks = { h: [], r: [] }; }

/* ---- STEP 3. In doPost(), right below
 *      if (b.action === 'applied') return json_(saveApplied_(b));
 * add: */
    if (b.action === 'jobmark') return json_(saveJobMark_(b));

/* ---- STEP 4. Add these two NEW functions anywhere (e.g. below readApplied_): */
/* job marks: "Not suitable" (hidden for good) and C1 "read" ticks — kept in Script Properties, not in the sheet */
function readJobMarks_() {
  try { const m = JSON.parse(props_().getProperty('JOB_MARKS') || '{}'); return { h: m.h || [], r: m.r || [] }; }
  catch (e) { return { h: [], r: [] }; }
}
function saveJobMark_(b) {
  const k = String(b.key || '').trim().toLowerCase().slice(0, 300); if (!k) return { ok: false, error: 'no job key' };
  const m = readJobMarks_();
  if (b.mark === 'hide') { m.h = [k].concat(m.h.filter(x => x !== k)); m.r = m.r.filter(x => x !== k); }
  else if (b.mark === 'read') m.r = [k].concat(m.r.filter(x => x !== k));
  else if (b.mark === 'unread') m.r = m.r.filter(x => x !== k);
  const fit = () => JSON.stringify(m).length > 8500;                 // a property holds about 9 KB: drop the oldest marks
  while (fit() && (m.h.length > 1 || m.r.length)) { if (m.r.length > m.h.length / 2) m.r.pop(); else m.h.pop(); }
  props_().setProperty('JOB_MARKS', JSON.stringify(m));
  return { ok: true, marks: m };
}

/* ---- STEP 5 (T3 dates). REPLACE your whole  function earnDateCol_(t) {...}  line and the whole
 *      function readEarn20_(days) {...}  with these three functions: */
function earnDateCol_(t) { const c = t.v[t.h].findIndex(x => /\bdate\b/i.test(String(x).trim())); return c >= 0 ? c : t.dc; }
// the date of row r: the date cell, else the date written in the amount cell's note, else the date of its day-block
function earnRowDate_(t, r, dcol, notes) {
  if (dcol >= 0) {
    const x = t.v[r][dcol];
    if (x instanceof Date) return ymd_(x);
    const m = String(x || '').trim().match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
    if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  }
  const n = String((notes && notes[r] && notes[r][0]) || '').match(/\d{4}-\d{2}-\d{2}/); if (n) return n[0];
  const b = (t.blocks || []).find(b => r >= b.start && r <= b.end); return b ? b.date : '';
}
function readEarn20_(days) {
  const t = earn20Table_(), dcol = earnDateCol_(t), out = [];
  let notes = null; try { notes = t.sh.getRange(1, EARN_AMT_COL, t.v.length, 1).getNotes(); } catch (e) {}
  for (let r = EARN_ROW - 1; r < t.v.length && out.length < 15; r++) {       // newest rows are at the top
    const a = t.v[r][EARN_AMT_COL - 1]; if (a === '' || a === null) continue;
    out.push({ date: earnRowDate_(t, r, dcol, notes), amount: Number(a) || 0, means: String(t.v[r][EARN_MEANS_COL - 1] || '') });
  }
  t.means = EARN_MEANS_COL - 1;
  return { tab: EARN_IN_TAB, entries: out, means: earnMeans_(t) };
}

/* ---- STEP 6 (T3 dates). In function addEarn20_(b), REPLACE these lines:
 *
 *   sh.getRange(EARN_ROW, EARN_MEANS_COL).setValue(means);
 *   try {
 *     const t = earn20Table_(), dcol = earnDateCol_(t);
 *     if (dcol >= 0) { const p = String(b.date || ymd_(new Date())).split('-').map(Number); sh.getRange(EARN_ROW, dcol + 1).setValue(new Date(p[0], p[1] - 1, p[2])); }
 *   } catch (e) {}
 *
 * with: */
  sh.getRange(EARN_ROW, EARN_MEANS_COL).setValue(means);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? String(b.date) : ymd_(new Date());
  sh.getRange(EARN_ROW, EARN_AMT_COL).setNote('Date: ' + day);          // the date always travels with the amount
  try {
    const t = earn20Table_(), dcol = earnDateCol_(t);
    if (dcol >= 0 && dcol !== EARN_AMT_COL - 1 && dcol !== EARN_MEANS_COL - 1) { const p = day.split('-').map(Number); sh.getRange(EARN_ROW, dcol + 1).setValue(new Date(p[0], p[1] - 1, p[2])); }
  } catch (e) {}

/* ---- STEP 7 (job link). In function saveApplied_(b), REPLACE these two lines:
 *
 *   sh.getRange(4, 1, 1, width).setValues([row]);
 *   return { ok: true, row: 4 };
 *
 * with: */
  sh.getRange(4, 1, 1, width).setValues([row]);
  linkJobCell_(sh, m, val);
  return { ok: true, row: 4 };

/* ---- and add this NEW function (e.g. just above function readApplied_): */
// the job title cell (your "Job applications" column) becomes a clickable link to the advertisement
function linkJobCell_(sh, m, val) {
  const url = String(val.url || '').trim(); if (!/^https?:\/\//i.test(url)) return;
  const col = m.post !== undefined ? m.post : m.url; if (col === undefined) return;
  const text = String((col === m.post ? val.post : '') || url);
  try { sh.getRange(4, col + 1).setRichTextValue(SpreadsheetApp.newRichTextValue().setText(text).setLinkUrl(url).build()); }
  catch (e) { sh.getRange(4, col + 1).setFormula('=HYPERLINK("' + url.replace(/"/g, '%22') + '","' + text.replace(/"/g, "'") + '")'); }
}
