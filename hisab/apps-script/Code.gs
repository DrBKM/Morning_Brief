/**
 * Hisab — split expenses with friends.  Backend: this Apps Script + one Google Sheet.
 *
 * Setup (once):
 *  1. Create a new Google Sheet (e.g. "Hisab data").  Extensions -> Apps Script.
 *  2. Paste this file as Code.gs -> Save -> run setup() once and allow access.
 *  3. Deploy -> New deployment -> Web app: Execute as "Me", Who has access "Anyone".
 *     Copy the /exec URL into API_URL at the top of index.html.
 *  Later edits: Deploy -> Manage deployments -> Edit -> Version: New version (the URL stays the same).
 *
 * Security model: every group has a random secret key.  Only someone with the group link (id + key)
 * can read or change that group.  Keep links private, like a WhatsApp group invite.
 */
const T = {
  groups:   ['id', 'name', 'key', 'currency', 'created', 'by'],
  members:  ['group', 'id', 'name', 'upi', 'created'],
  expenses: ['group', 'id', 'kind', 'date', 'desc', 'category', 'amount', 'paidBy', 'splits', 'note', 'by', 'created', 'updated', 'deleted']
};
const LIMITS = { groupsPerDay: 50, membersPerGroup: 50, expensesPerGroup: 5000 };
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'SGD', 'AED', 'JPY', 'AUD', 'CAD'];

function setup() { Object.keys(T).forEach(sheet_); Logger.log('Hisab sheets ready'); }

function doGet() { return json_({ ok: true, app: 'Hisab', version: 1 }); }

function doPost(e) {
  let b;
  try { b = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return json_({ ok: false, error: 'Bad request' }); }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    switch (b.action) {
      case 'create':        return json_(createGroup_(b));
      case 'get':           return json_(withGroup_(b, g => readGroup_(g)));
      case 'addMember':     return json_(withGroup_(b, g => addMember_(g, b)));
      case 'updateMember':  return json_(withGroup_(b, g => updateMember_(g, b)));
      case 'saveExpense':   return json_(withGroup_(b, g => saveExpense_(g, b.exp || {})));
      case 'deleteExpense': return json_(withGroup_(b, g => setDeleted_(g, b.id, b.undo ? '' : 'yes')));
      case 'renameGroup':   return json_(withGroup_(b, g => renameGroup_(g, b.name)));
      default:              return json_({ ok: false, error: 'Unknown action' });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally { try { lock.releaseLock(); } catch (x) {} }
}

/* ---------------- groups ---------------- */
function createGroup_(b) {
  const name = clean_(b.name, 60);
  if (!name) throw new Error('Group name is required');
  const members = (b.members || []).map(m => ({ name: clean_(m.name, 40), upi: cleanUpi_(m.upi) })).filter(m => m.name);
  if (members.length < 2) throw new Error('Add at least two people');
  if (members.length > LIMITS.membersPerGroup) throw new Error('Too many people');
  const today = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
  const made = rows_('groups').filter(r => String(r.created).slice(0, 10) === today).length;
  if (made >= LIMITS.groupsPerDay) throw new Error('Daily limit for new groups reached. Try tomorrow.');
  const id = rid_(8), key = rid_(20), now = new Date().toISOString();
  append_('groups', { id: id, name: name, key: key, currency: CURRENCIES.indexOf(b.currency) >= 0 ? b.currency : 'INR', created: now, by: clean_(b.by, 40) });
  members.forEach(m => append_('members', { group: id, id: rid_(6), name: m.name, upi: m.upi, created: now }));
  return { ok: true, g: id, k: key };
}
function withGroup_(b, fn) {
  const g = rows_('groups').filter(r => r.id === String(b.g || ''))[0];
  if (!g || !b.k || g.key !== String(b.k)) return { ok: false, error: 'Group not found or link is wrong' };
  return fn(g);
}
function readGroup_(g) {
  const members = rows_('members').filter(r => r.group === g.id).map(r => ({ id: r.id, name: r.name, upi: r.upi }));
  const expenses = rows_('expenses').filter(r => r.group === g.id && r.deleted !== 'yes').map(r => ({
    id: r.id, kind: r.kind, date: r.date, desc: r.desc, category: r.category, amount: Number(r.amount),
    paidBy: r.paidBy, splits: safeJson_(r.splits), note: r.note, by: r.by, created: r.created, updated: r.updated }));
  return { ok: true, group: { id: g.id, name: g.name, currency: g.currency, created: g.created }, members: members, expenses: expenses };
}
function renameGroup_(g, name) {
  name = clean_(name, 60); if (!name) throw new Error('Name is required');
  update_('groups', r => r.id === g.id, { name: name });
  return { ok: true };
}

/* ---------------- members ---------------- */
function addMember_(g, b) {
  const name = clean_(b.name, 40); if (!name) throw new Error('Name is required');
  const list = rows_('members').filter(r => r.group === g.id);
  if (list.length >= LIMITS.membersPerGroup) throw new Error('Too many people in this group');
  if (list.some(r => r.name.toLowerCase() === name.toLowerCase())) throw new Error(name + ' is already in the group');
  const id = rid_(6);
  append_('members', { group: g.id, id: id, name: name, upi: cleanUpi_(b.upi), created: new Date().toISOString() });
  return { ok: true, id: id };
}
function updateMember_(g, b) {
  const name = clean_(b.name, 40); if (!name) throw new Error('Name is required');
  const n = update_('members', r => r.group === g.id && r.id === String(b.id), { name: name, upi: cleanUpi_(b.upi) });
  return n ? { ok: true } : { ok: false, error: 'Person not found' };
}

/* ---------------- expenses and payments ---------------- */
function saveExpense_(g, x) {
  const ids = rows_('members').filter(r => r.group === g.id).map(r => r.id);
  const kind = x.kind === 'payment' ? 'payment' : 'expense';
  const amount = Math.round(Number(x.amount) * 100) / 100;
  if (!(amount > 0 && amount <= 1e9)) throw new Error('Amount must be more than 0');
  if (ids.indexOf(String(x.paidBy)) < 0) throw new Error('Choose who paid');
  const splits = {}; let total = 0;
  Object.keys(x.splits || {}).forEach(id => {
    const v = Math.round(Number(x.splits[id]) * 100) / 100;
    if (ids.indexOf(id) < 0) throw new Error('Unknown person in split');
    if (v < 0) throw new Error('Split amounts cannot be negative');
    if (v > 0) { splits[id] = v; total += v; }
  });
  if (!Object.keys(splits).length) throw new Error('Choose who shares this expense');
  if (Math.abs(total - amount) > 0.011) throw new Error('Split total does not match the amount');
  if (kind === 'payment' && splits[x.paidBy]) throw new Error('A payment must go to someone else');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(x.date)) ? String(x.date) : Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
  const row = { group: g.id, kind: kind, date: date, desc: clean_(x.desc, 80) || (kind === 'payment' ? 'Payment' : 'Expense'),
    category: clean_(x.category, 20) || 'Other', amount: amount, paidBy: String(x.paidBy), splits: JSON.stringify(splits),
    note: clean_(x.note, 200), by: clean_(x.by, 40), updated: new Date().toISOString() };
  if (x.id) {
    const n = update_('expenses', r => r.group === g.id && r.id === String(x.id), row);
    if (!n) throw new Error('Expense not found');
    return { ok: true, id: String(x.id) };
  }
  if (rows_('expenses').filter(r => r.group === g.id).length >= LIMITS.expensesPerGroup) throw new Error('This group is full');
  row.id = rid_(10); row.created = row.updated; row.deleted = '';
  append_('expenses', row);
  return { ok: true, id: row.id };
}
function setDeleted_(g, id, flag) {
  const n = update_('expenses', r => r.group === g.id && r.id === String(id), { deleted: flag, updated: new Date().toISOString() });
  return n ? { ok: true } : { ok: false, error: 'Expense not found' };
}

/* ---------------- sheet helpers ---------------- */
function sheet_(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, T[name].length).setValues([T[name]]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange(1, 1, sh.getMaxRows(), T[name].length).setNumberFormat('@');   // keep everything as plain text
  }
  return sh;
}
function rows_(name) {
  const v = sheet_(name).getDataRange().getValues(), head = T[name];
  return v.slice(1).map((r, i) => { const o = { _row: i + 2 }; head.forEach((h, j) => o[h] = r[j] === undefined ? '' : String(r[j])); return o; });
}
function append_(name, obj) {
  sheet_(name).appendRow(T[name].map(h => safeCell_(obj[h])));
}
function update_(name, match, patch) {
  const sh = sheet_(name), head = T[name]; let n = 0;
  rows_(name).forEach(r => {
    if (!match(r)) return;
    const vals = head.map(h => safeCell_(patch.hasOwnProperty(h) ? patch[h] : r[h]));
    sh.getRange(r._row, 1, 1, head.length).setValues([vals]); n++;
  });
  return n;
}
function safeCell_(v) {                       // stop text being read as a formula
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return v;
  const s = String(v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}
function clean_(s, n) { return String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n); }
function cleanUpi_(s) { s = clean_(s, 60); return /^[\w.\-]{2,}@[a-zA-Z][\w.]{1,}$/.test(s) ? s : ''; }
function safeJson_(s) { try { return JSON.parse(s) || {}; } catch (e) { return {}; } }
function rid_(n) {
  const a = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = ''; const bytes = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  for (let i = 0; i < n; i++) s += a[parseInt(bytes.substr(i * 2, 2), 16) % a.length];
  return s;
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
