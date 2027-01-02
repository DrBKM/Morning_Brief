/**
 * Morning Brief helper (version 2)
 *  - gives the GitHub Action your tasks, important Gmail and the FFA_TIE watchlist
 *  - writes the daily news / lean back into FFA_TIE (columns C and D)
 *  - keeps the Trade_Journal tab that the web page adds decisions to
 *  - marks today's decisions Correct / Wrong at 3:45 PM (optional trigger)
 *
 * Setup (once):
 *  1. Paste this file over the old MorningBrief file -> Save.
 *  2. Run setToken() once (allow access). It keeps an existing token, so GitHub secrets stay valid.
 *  3. Run installAutoResult() once if you want automatic Correct/Wrong marking at 3:45 PM.
 *  4. Deploy -> Manage deployments -> Edit (pencil) -> Version: New version -> Deploy.
 *     (Keep the same deployment so the /exec URL does not change.)
 */
const SHEET_ID = '1zbibhAo405h4YtCEoxrr2ztyeoaUlgnv4Ip3jRdAGPQ';
const TAB_GID = 1149256767;          // task tab (#gid=... in your link)
const MAX_ROWS = 150;                // newest task rows sent to Claude
const WATCH_TAB = 'FFA_TIE';         // stock watchlist tab
const JOURNAL_TAB = 'Trade_Journal'; // created automatically
const MAIL_QUERY = 'in:inbox newer_than:1d (is:important OR is:starred) -category:promotions -category:social';
const HABIT_TAB = 'Habits';         // daily WRYTINGS ticks (created automatically)
// Daily writing ritual: paste the link (or ID) of your Evening_Rituals Google Doc between the quotes
const RITUAL_DOC = 'https://docs.google.com/document/d/1zhKCgG5-c5YMWrL5apqqtWcqzwwHah3kiSO-YCo8KZA/edit?tab=t.0';
const RITUAL_TAB = 'Evening_Ritual';   // the doc tab whose title contains this text (yours: Dailly_Evening_Ritual…)
const RITUAL_NEWEST_FIRST = true;      // new days go above the latest dated entry (false = at the end of the tab)
// E-mail of new job finds (sent by the morning run through this script, from your own Gmail)
const MAIL_TO = '';                  // empty = your own Gmail address; or e.g. 'you@example.com, other@example.com'
const MAIL_NAME = 'Morning Brief';   // sender name shown in the inbox
const MAIL_FROM = '';                // optional: a "Send mail as" address of your own domain (e.g. 'brief@expertphysics.in'),
                                     // added first in Gmail ▸ Settings ▸ Accounts ▸ Send mail as. Empty = your Gmail address.
// Shared YouTube doc (a new tab is added every week). It must be shared (Viewer is enough) with THIS Google account.
const VIDEO_DOC = 'https://docs.google.com/document/d/1FzKi8Yv-kOjYPuhvvHD5gFcOB2tzD9hODCuFyrYLM-0/edit';
const VIDEO_TAB = 'Saved_Videos';    // the links you tick go here, with your note (created automatically)
const OLD_VIDEO_TAB = 'Videos';      // your tab with "Workflow to make YT video"; old ★ saves are moved out of it once
const YT_LOG_TAB = 'YT_Workflow_Log';// one row per finished video (created automatically)
const JOB_TAB = 'Job_Appl';          // jobs you applied for: a new row is added below row 3
const EXP_TAB = 'Transactions_20';   // daily expenses: amount goes in "Money spent" (column E), new row inserted above EXP_ROW
const EXP_ROW = 5, EXP_AMT_COL = 5;
const EXP_CAT_TAB = 'Sum_May25_Onward', EXP_CAT_COL = 2;   // expense categories: column B of this tab
const EARN_TAB = '1st_Jan_2026_Onward';
const EARN_IN_TAB = 'Transactions_20';   // daily earnings: each new one is a new row inserted above EARN_ROW
const EARN_ROW = 5, EARN_AMT_COL = 15, EARN_MEANS_COL = 16;   // row 5; column O = NET earning, column P = Means of Earning (dropdown)
const EARN_LOG = 'Earn_Log';               // every amount added from the page is also listed here (Date, Head, Amount, Note)
   // the Income table (Planned / Actual / Diff.) is read from this tab
const HEALTH_TAB = 'Health_Daily';   // daily walk steps, water and medicine (created automatically)
const MEDS = ['Morning medicine', 'Night medicine'];   // one tick box each on the page: rename / add as you like
const SOCIAL_TAB = 'Social_Posts'; // LinkedIn / Facebook drafts you liked (created automatically)
const SUGAR_TAB = 'Diabetes';
const GRAMMAR_TAB = 'Grammar_Lessons';   // daily grammar lessons: learnt / 7-day / 30-day revision dates (created automatically)
const CHARM_TAB = 'Charisma_Log';        // charisma & storytelling lessons you marked done (created automatically)        // blood-sugar log (created automatically)
const HABITS = [['W', 'Writing 200 words on my day (30 min)'], ['R', 'Reading a research article (1 hr)'],
  ['Y', 'Revising Physics (1 hr)'], ['T', 'Trading plan and execution (1 hr)'], ['I', 'Instruments revision (15 min)'],
  ['N', 'Sharpening negotiation skills (15 min)'], ['G', 'Measuring gravity of the present situation (15 min)'],
  ['S', 'Spirituality and health (mental and physical)']];
const SUGAR_TYPES = ['Fasting', 'Post-meal (2 hr)', 'Pre-meal', 'Bedtime', 'Random'];
const J_BASE = ['ID', 'Date', 'Time', 'Instrument', 'Direction', 'Entry', 'Stop loss', 'Target',
                'Points / reason', 'Confidence', 'Result', 'Exit / close', 'Result note', 'Updated'];
// TRENDS checklist: columns O..T (✓ / ✗), score in U, GO / NO-GO in V, report from column X
const CHECK = [['T', 'Trend with momentum'], ['R', 'Risk & reward'], ['E', 'Entry time & candlestick pattern'],
               ['N', 'No overtrade / aggressive trade'], ['D', 'Disciplined & without distractions'],
               ['S', 'Stop button: no time & money waste']];
const CHECK_HEAD = CHECK.map(c => c[0] + ': ' + c[1]);
const J_HEAD = J_BASE.concat(CHECK_HEAD, ['Checklist (of 6)', 'Verdict']);
const QUOTE = 'Trade the market, not your mind';
const KEY_LINE = 'Key: Thousand times one punch';

function props_() { return PropertiesService.getScriptProperties(); }
function journalKey_() {
  let k = props_().getProperty('JOURNAL_KEY');
  if (!k) { k = Utilities.getUuid().replace(/-/g, ''); props_().setProperty('JOURNAL_KEY', k); }
  return k;
}
function ss_() { return SpreadsheetApp.openById(SHEET_ID); }

/* ---------------- GET ---------------- */
function doGet(e) {
  const p = (e && e.parameter) || {};
  const token = props_().getProperty('BRIEF_TOKEN');
  if (token && p.token === token && p.what === 'nse') {   // GitHub Action: NSE data when NSE blocks GitHub
    return json_(nseFetch_(String(p.path || '')));
  }
  if (token && p.token === token) {                       // GitHub Action: full morning data
    const res = { ok: true, tz: Session.getScriptTimeZone(), journalKey: journalKey_() };
    try { res.tasks = readTasks_(); } catch (err) { res.tasks = { error: String(err) }; }
    try { res.emails = readEmails_(); } catch (err) { res.emails = []; res.mailError = String(err); }
    try { res.jobmails = readJobMails_(); } catch (err) { res.jobmails = []; res.jobmailError = String(err); }
    try { res.watch = readWatch_(); } catch (err) { res.watch = { error: String(err) }; }
    try { res.pis = readPis_(); } catch (err) { res.pis = { error: String(err) }; }
    try { res.applied = readApplied_(); } catch (err) { res.applied = []; }
    try { res.grammar = readGrammar_(true); } catch (err) { res.grammarError = String(err); }
    try { res.charm_done = readCharmDone_(); } catch (err) { res.charmError = String(err); }
    try { res.ca_read = readCaIds_(); } catch (err) { res.caError = String(err); }
    return json_(res);
  }
  if (p.jkey && p.jkey === journalKey_()) {               // web page: journal, habits, sugar log
    const out = { ok: true, journal: readJournal_(80) };
    try { out.habits = readHabits_(400); } catch (err) { out.habitError = String(err); }
    try { out.sugar = readSugar_(400); } catch (err) { out.sugarError = String(err); }
    try { out.diet = readDiet_(); } catch (err) { out.dietError = String(err.message || err); }
    try { out.projects = readProjects_(); } catch (err) { out.projectError = String(err); }
    try { out.swot = readSwot_(); } catch (err) { out.swotError = String(err.message || err); }
    try { out.thoughts = readThoughts_(400); } catch (err) { out.thoughtError = String(err.message || err); }
    try { out.pis = readPis_(); } catch (err) { out.piError = String(err); }
    try { out.videos = readVideos_(); } catch (err) { out.videoError = String(err.message || err); }
    try { out.earn = readEarn20_(45); } catch (err) { out.earnError = String(err.message || err); }
    try { out.ytflow = readYtFlow_(); } catch (err) { out.ytflowError = String(err.message || err); }
    try { out.applied = readApplied_(); } catch (err) { out.appliedError = String(err.message || err); }
    try { out.expenses = readExpenses_(); } catch (err) { out.expError = String(err.message || err); }
    try { out.health = readHealth_(120); } catch (err) { out.healthError = String(err.message || err); }
    try { out.posts = readPosts_(30); } catch (err) { out.postError = String(err); }
    try { out.ritual = readRitual_(10); } catch (err) { out.ritualError = String(err.message || err); }
    try { out.grammar = readGrammar_(false); } catch (err) { out.grammarError = String(err.message || err); }
    try { out.charmDone = readCharmDone_(); } catch (err) { out.charmError = String(err.message || err); }
    try { out.ca_read = readCaIds_(); } catch (err) { out.caError = String(err.message || err); }
    try { out.gkstate = readState_(); } catch (err) { out.stateError = String(err.message || err); }
    try { out.keycoding = readKc_(); } catch (err) { out.kcError = String(err.message || err); }
    try { out.vocab = readVocab_(); } catch (err) { out.vocabError = String(err.message || err); }
    try { out.mnem = readMnem_(); } catch (err) { out.mnemError = String(err.message || err); }
    try { out.practice = readPractice_(); } catch (err) { out.practiceError = String(err.message || err); }
    try { out.weekly = readWeekly_(12); } catch (err) { out.weeklyError = String(err.message || err); }
    return json_(out);
  }
  return json_({ ok: false, error: 'unauthorised' });
}

/* ---------------- POST ---------------- */
function doPost(e) {
  let b = {};
  try { b = JSON.parse(e.postData.contents || '{}'); } catch (err) { return json_({ ok: false, error: 'bad request' }); }
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const token = props_().getProperty('BRIEF_TOKEN');
    if (b.action === 'watch' && token && b.token === token) return json_(writeWatch_(b.items || [], b.date || ''));
    if (b.action === 'mail' && token && b.token === token) return json_(sendBriefMail_(b.subject, b.html));
    if (b.action === 'grammar_add' && token && b.token === token) return json_(addGrammar_(b));
    if (b.action === 'pis' && token && b.token === token) return json_(writePis_(b.rows || [], b.date || '', b.gov || []));
    if (b.jkey !== journalKey_()) return json_({ ok: false, error: 'unauthorised' });
    if (b.action === 'add') return json_(addTrade_(b.t || {}));
    if (b.action === 'result') return json_(setResult_(b));
    if (b.action === 'habit') return json_(saveHabit_(b));
    if (b.action === 'sugar') return json_(addSugar_(b));
    if (b.action === 'project') return json_(updateProject_(b));
    if (b.action === 'projprio') return json_(setProjectPrio_(b));
    if (b.action === 'thought') return json_(addThought_(b));
    if (b.action === 'swotadd') return json_(swdAdd_(b));
    if (b.action === 'swotscore') return json_(swdScore_(b));
    if (b.action === 'swotdel') return json_(swdDel_(b));
    if (b.action === 'ritual') return json_(writeRitual_(b));
    if (b.action === 'post') return json_(savePost_(b));
    if (b.action === 'diet') return json_(saveDiet_(b));
    if (b.action === 'video') return json_(saveVideo_(b));
    if (b.action === 'ytstep') return json_(ytStep_(b));
    if (b.action === 'ytdone') return json_(ytFinish_(b));
    if (b.action === 'applied') return json_(saveApplied_(b));
    if (b.action === 'expense') return json_(addExpense_(b));
    if (b.action === 'health') return json_(saveHealth_(b));
    if (b.action === 'earn') return json_(addEarn20_(b));
    if (b.action === 'grammar') return json_(markGrammar_(b));
    if (b.action === 'ca_read') return json_(caRead_(b));
    if (b.action === 'state') return json_(saveState_(b));
    if (b.action === 'practice') return json_(savePractice_(b));
    if (b.action === 'vocab') return json_(saveVocab_(b));
    if (b.action === 'mnem') return json_(saveMnem_(b));
    if (b.action === 'keycoding') return json_(saveKc_(b));
    if (b.action === 'weekly') return json_(saveWeekly_(b));
    if (b.action === 'charmdone') return json_(charmDone_(b));
    return json_({ ok: false, error: 'unknown action' });
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  } finally { lock.releaseLock(); }
}

/* ---------------- e-mail from the morning run ---------------- */
function sendBriefMail_(subject, html) {
  const to = MAIL_TO || Session.getEffectiveUser().getEmail();
  const plain = String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(li|p|h3)>/gi, '\n').replace(/<[^>]+>/g, '');
  const opt = { htmlBody: String(html || ''), name: MAIL_NAME };
  if (MAIL_FROM) {
    if (GmailApp.getAliases().indexOf(MAIL_FROM) < 0) return { ok: false, error: MAIL_FROM + ' is not a Send-mail-as address of this Gmail' };
    opt.from = MAIL_FROM;
  }
  GmailApp.sendEmail(to, String(subject || 'Morning Brief'), plain, opt);
  return { ok: true, to: to };
}
function testMail() {   // run once from the editor to allow sending and to see a test message
  Logger.log(JSON.stringify(sendBriefMail_('Morning Brief: test e-mail', '<p>E-mail from the Morning Brief works.</p>')));
}

/* ---------------- tasks + mail ---------------- */
function readTasks_() {
  const sh = ss_().getSheets().filter(s => s.getSheetId() === TAB_GID)[0];
  if (!sh) return { error: 'tab not found' };
  const v = sh.getDataRange().getDisplayValues();
  const rows = v.slice(1).filter(r => r.some(c => String(c).trim() !== ''));
  return { sheet: sh.getName(), header: v[0], rows: rows.slice(-MAX_ROWS) };
}
/* ---------------- LinkedIn job-alert e-mails ---------------- */
// In LinkedIn: Jobs > search > "Set alert" (daily, e-mail), one alert per role type. The morning run reads those alert
// e-mails (nothing else) and adds the posts to the jobs list.
const JOBMAIL_QUERY = '(from:jobalerts-noreply@linkedin.com OR from:jobs-noreply@linkedin.com OR from:jobs-listings@linkedin.com OR from:jobalerts@linkedin.com) newer_than:4d';
function readJobMails_() {
  const canon = u => 'https://www.linkedin.com/jobs/view/' + u;
  return GmailApp.search(JOBMAIL_QUERY, 0, 15).map(t => {
    const m = t.getMessages().pop();
    const raw = m.getPlainBody() + ' ' + m.getBody();
    const ids = {}; let x; const re = /linkedin\.com\/(?:comm\/)?jobs\/view\/(?:[^\s"'<>?\/]*-)?(\d{6,})/g;
    while ((x = re.exec(raw)) !== null) ids[x[1]] = 1;
    const body = m.getPlainBody()
      .replace(/https?:\/\/[^\s]*linkedin\.com\/(?:comm\/)?jobs\/view\/(?:[^\s?\/]*-)?(\d{6,})[^\s]*/g, (a, id) => canon(id))
      .replace(/https?:\/\/(?!www\.linkedin\.com\/jobs\/view\/)\S+/g, '')                          // drop every other tracking link
      .replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').slice(0, 6000);
    return { subject: m.getSubject(), date: m.getDate().toISOString(), body: body, links: Object.keys(ids).map(canon) };
  });
}

function readEmails_() {
  return GmailApp.search(MAIL_QUERY, 0, 25).map(t => {
    const m = t.getMessages().pop();
    return {
      from: m.getFrom(), subject: m.getSubject(), date: m.getDate().toISOString(),
      snippet: m.getPlainBody().replace(/\s+/g, ' ').slice(0, 300),
      unread: t.isUnread(), link: 'https://mail.google.com/mail/u/0/#inbox/' + t.getId()
    };
  });
}

/* ---------------- watchlist (FFA_TIE) ---------------- */
// Columns are found by their header text, so you can move them around.
// "Fundamentals" + "Fund. checked" are added right after "Why" the first time.
function watchCols_(sh) {
  let head = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  if (!head.some(h => /fundamental/i.test(h))) {
    sh.insertColumnsAfter(2, 2);
    sh.getRange(1, 3, 1, 2).setValues([['Fundamentals (auto · every 15 days)', 'Fund. checked']]).setFontWeight('bold');
    sh.setColumnWidth(3, 420); sh.getRange(2, 3, Math.max(1, sh.getMaxRows() - 1), 1).setWrap(true);
    head = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  }
  const col = re => head.findIndex(h => re.test(h)) + 1;   // 0 = not found
  return { fund: col(/fundamental/i), checked: col(/checked/i), news: col(/news/i), action: col(/action/i) };
}
function readWatch_() {
  const sh = ss_().getSheetByName(WATCH_TAB);
  if (!sh) return { error: 'tab ' + WATCH_TAB + ' not found' };
  const c = watchCols_(sh), v = sh.getDataRange().getDisplayValues(), out = [];
  const at = (row, k) => c[k] ? row[c[k] - 1] || '' : '';
  for (let i = 1; i < v.length && out.length < 120; i++) {
    if (String(v[i][0]).trim()) out.push({ row: i + 1, stock: v[i][0], why: v[i][1] || '', fund: at(v[i], 'fund'),
      checked: at(v[i], 'checked'), news: at(v[i], 'news'), action: at(v[i], 'action') });
  }
  return { sheet: WATCH_TAB, header: v[0], rows: out };
}
// News / Action get "🤖 date: ..." and are never written over text you typed yourself.
// Fundamentals: your own text is kept until its 'Fund. checked' date is 15 days old, then refreshed.
function writeWatch_(items, date) {
  const sh = ss_().getSheetByName(WATCH_TAB);
  if (!sh) return { ok: false, error: 'tab not found' };
  const c = watchCols_(sh), today = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
  const auto = t => !t || /^(🤖|✅|🟡|🔴|⚪)/.test(t);
  let n = 0;
  items.forEach(it => {
    const r = Number(it.row); if (!(r > 1)) return;
    const put = (col, text, prefix) => {
      if (!col || !text) return false;
      const cell = sh.getRange(r, col), old = String(cell.getDisplayValue()).trim();
      if (!auto(old)) return false;
      cell.setValue(prefix ? '🤖 ' + date + ': ' + text : text); n++; return true;
    };
    put(c.news, it.news, true);
    put(c.action, it.lean, true);
    if (c.fund && it.fund) { sh.getRange(r, c.fund).setValue(it.fund); n++; }      // 15-day refresh replaces any text
    if (c.checked && (it.fund || it.stamp)) sh.getRange(r, c.checked).setNumberFormat('@').setValue(today);
  });
  return { ok: true, written: n };
}

/* ---------------- trade journal ---------------- */
function journalSheet_() {
  const ss = ss_();
  let sh = ss.getSheetByName(JOURNAL_TAB);
  if (!sh) {
    sh = ss.insertSheet(JOURNAL_TAB);
    sh.getRange(1, 1, 1, J_BASE.length).setValues([J_BASE]).setFontWeight('bold').setBackground('#e8eefc');
    sh.setFrozenRows(1);
  }
  if (String(sh.getRange(1, 15).getValue()) !== CHECK_HEAD[0]) setupChecklist_(sh);
  return sh;
}
// adds the TRENDS checklist columns, GO / NO-GO verdict and the report block (runs once by itself)
function setupChecklist_(sh) {
  if (sh.getMaxColumns() < 30) sh.insertColumnsAfter(sh.getMaxColumns(), 30 - sh.getMaxColumns());
  sh.getRange(1, 15, 1, 6).setValues([CHECK_HEAD]).setFontWeight('bold').setBackground('#fff4d6').setWrap(true);
  sh.getRange('U1').setFormula('={"Checklist (of 6)";ARRAYFORMULA(IF(A2:A="",,MMULT((O2:T="✓")*1,SEQUENCE(6,1,1,0))))}');
  sh.getRange('V1').setFormula('={"Verdict";ARRAYFORMULA(IF(A2:A="",,IF(MMULT((O2:T<>"")*1,SEQUENCE(6,1,1,0))=0,"—",IF(U2:U=6,"GO","NO-GO"))))}');
  sh.getRange('U1:V1').setFontWeight('bold').setBackground('#fff4d6');
  sh.getRange('O2:T2000').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['✓', '✗'], true).build())
    .setHorizontalAlignment('center');
  sh.setColumnWidths(15, 6, 95);
  sh.getRange('B2:B').setNumberFormat('yyyy-mm-dd');
  const v = sh.getRange('V2:V2000'), rules = sh.getConditionalFormatRules();
  rules.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('GO').setBackground('#c9f2d6').setFontColor('#11683a').setBold(true).setRanges([v]).build());
  rules.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('NO-GO').setBackground('#fbd5d2').setFontColor('#9b1c14').setBold(true).setRanges([v]).build());
  sh.setConditionalFormatRules(rules);
  writeReport_(sh);
}
function writeReport_(sh) {
  const per = ',$B$2:$B,">="&$Y$3,$B$2:$B,"<="&$AA$3';
  const cnt = x => 'COUNTIFS($A$2:$A,"<>"' + per + x + ')';
  const win = x => { const c = cnt(x + ',$K$2:$K,"Correct*"'), w = cnt(x + ',$K$2:$K,"Wrong*"');
    return '=IFERROR(TEXT(' + c + '/(' + c + '+' + w + '),"0%"),"–")'; };
  sh.getRange('X1:AA1').merge().setValue('“' + QUOTE + '”').setFontSize(15).setFontWeight('bold').setFontColor('#ffffff')
    .setBackground('#14213d').setHorizontalAlignment('center');
  sh.getRange('X2:AA2').merge().setValue(KEY_LINE).setFontStyle('italic').setFontWeight('bold').setFontColor('#14213d')
    .setBackground('#fcd34d').setHorizontalAlignment('center');
  sh.getRange('X3:AA3').setValues([['Report from', '', 'to', '']]).setFontWeight('bold');
  sh.getRange('Y3').setFormula('=EOMONTH(TODAY(),-1)+1').setNumberFormat('yyyy-mm-dd').setBackground('#fff9c4');
  sh.getRange('AA3').setFormula('=TODAY()').setNumberFormat('yyyy-mm-dd').setBackground('#fff9c4');
  const rows = [
    ['Decision report', 'Count', 'Win rate', ''],
    ['Decisions logged', '=' + cnt(''), win(''), ''],
    ['GO (all 6 ✓)', '=' + cnt(',$V$2:$V,"GO"'), win(',$V$2:$V,"GO"'), ''],
    ['NO-GO (any ✗)', '=' + cnt(',$V$2:$V,"NO-GO"'), win(',$V$2:$V,"NO-GO"'), ''],
    ['Traded on NO-GO (rule broken)', '=' + cnt(',$V$2:$V,"NO-GO",$E$2:$E,"<>No trade",$K$2:$K,"<>Not taken"'), '', ''],
    ['Correct', '=' + cnt(',$K$2:$K,"Correct*"'), '', ''],
    ['Wrong', '=' + cnt(',$K$2:$K,"Wrong*"'), '', ''],
    ['Still open', '=' + cnt(',$K$2:$K,"Open"'), '', ''],
    ['Average checklist score (of 6)', '=IFERROR(ROUND(AVERAGEIFS($U$2:$U,$A$2:$A,"<>",$V$2:$V,"<>—"' + per + '),1),"–")', '', ''],
    ['', '', '', ''],
    ['Checklist item', 'Times ✓', 'Win rate when ✓', 'Win rate when ✗']
  ];
  CHECK.forEach((c, i) => { const col = String.fromCharCode(79 + i), r = '$' + col + '$2:$' + col;
    rows.push([CHECK_HEAD[i], '=' + cnt(',' + r + ',"✓"'), win(',' + r + ',"✓"'), win(',' + r + ',"✗"')]); });
  const rg = sh.getRange(5, 24, rows.length, 4);
  rg.setValues(rows.map(r => r.map(x => String(x).charAt(0) === '=' ? '' : x)));
  rows.forEach((r, i) => r.forEach((x, j) => { if (String(x).charAt(0) === '=') sh.getRange(5 + i, 24 + j).setFormula(x); }));
  [5, 15].forEach(r => sh.getRange(r, 24, 1, 4).setFontWeight('bold').setBackground('#e8eefc'));
  sh.getRange(5, 25, rows.length, 3).setHorizontalAlignment('center');
  sh.setColumnWidth(24, 250); sh.setColumnWidths(25, 3, 110);
}
// run this from the editor if you ever want to rebuild the checklist columns and the report
function setupChecklist() { setupChecklist_(journalSheet_()); Logger.log('Checklist and report ready in ' + JOURNAL_TAB); }
function readJournal_(n) {
  const sh = journalSheet_(), last = sh.getLastRow();
  if (last < 2) return [];
  const start = Math.max(2, last - n + 1);
  return sh.getRange(start, 1, last - start + 1, J_HEAD.length).getDisplayValues().reverse()
    .map(r => { const o = {}; J_HEAD.forEach((h, i) => o[h] = r[i]); return o; });
}
function addTrade_(t) {
  const sh = journalSheet_(), now = new Date(), tz = 'Asia/Kolkata';
  const clip = (s, n) => String(s == null ? '' : s).slice(0, n);
  const id = 'T' + Utilities.formatDate(now, tz, 'yyMMddHHmmss');
  sh.appendRow([id, Utilities.formatDate(now, tz, 'yyyy-MM-dd'), Utilities.formatDate(now, tz, 'HH:mm'),
    clip(t.instrument, 40).toUpperCase(), clip(t.direction, 20), clip(t.entry, 20), clip(t.sl, 20), clip(t.target, 20),
    clip(t.points, 1500), clip(t.confidence, 20), 'Open', '', '', ''].concat(
    CHECK.map((c, i) => { const m = String(t.check || '').charAt(i); return m === '✓' || m === '✗' ? m : ''; })));
  return { ok: true, id: id };
}
function setResult_(b) {
  const sh = journalSheet_(), ids = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
  for (let i = 1; i < ids.length; i++) {
    if (String(ids[i][0]) === String(b.id)) {
      const r = i + 1;
      sh.getRange(r, 11, 1, 4).setValues([[String(b.result || 'Open').slice(0, 30), String(b.exit || '').slice(0, 20),
        String(b.note || '').slice(0, 500), Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm')]]);
      return { ok: true };
    }
  }
  return { ok: false, error: 'decision not found' };
}

/* ---------------- daily habits: W R Y T I N G S ---------------- */
// Columns: Date | W R Y T I N G S (✓ or ✗) | Done | Note.  Summary for any date range on the right (cells N1:R14).
function habitSheet_() {
  const ss = ss_();
  let sh = ss.getSheetByName(HABIT_TAB);
  if (sh) return sh;
  sh = ss.insertSheet(HABIT_TAB);
  const head = ['Date'].concat(HABITS.map(h => h[0])).concat(['Done (of 8)', 'Note']);
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1); sh.setColumnWidth(1, 100); sh.setColumnWidths(2, 8, 38); sh.setColumnWidth(11, 260);
  HABITS.forEach((h, i) => sh.getRange(1, 2 + i).setNote(h[1]));
  const tick = SpreadsheetApp.newDataValidation().requireValueInList(['✓', '✗'], true).setAllowInvalid(false).build();
  sh.getRange('B2:I1000').setDataValidation(tick).setHorizontalAlignment('center');
  sh.getRange('A2:A1000').setNumberFormat('yyyy-mm-dd');
  sh.getRange('J2').setFormula('=ARRAYFORMULA(IF(A2:A="",,MMULT((B2:I="✓")*1,SEQUENCE(8,1,1,0))))');
  // summary block
  sh.getRange('M1:R1').setValues([['Summary', 'From', 'To', '', '', '']]).setFontWeight('bold');
  sh.getRange('N2').setFormula('=TODAY()-29'); sh.getRange('O2').setFormula('=TODAY()');
  sh.getRange('N2:O2').setNumberFormat('yyyy-mm-dd').setBackground('#fff8e1');
  sh.getRange('M3:R3').setValues([['Habit', 'Done ✓', 'Missed ✗', 'Not marked', '% done', 'Days in range']]).setFontWeight('bold');
  const rng = '$A$2:$A,">="&$N$2,$A$2:$A,"<="&$O$2';
  HABITS.forEach((h, i) => {
    const col = String.fromCharCode(66 + i), r = 4 + i;
    sh.getRange(r, 13).setValue(h[0] + '  ' + h[1]);
    sh.getRange(r, 14).setFormula(`=COUNTIFS(${col}$2:${col},"✓",${rng})`);
    sh.getRange(r, 15).setFormula(`=COUNTIFS(${col}$2:${col},"✗",${rng})`);
    sh.getRange(r, 18).setFormula('=$O$2-$N$2+1');
    sh.getRange(r, 16).setFormula(`=R${r}-N${r}-O${r}`);
    sh.getRange(r, 17).setFormula(`=IFERROR(N${r}/R${r},0)`).setNumberFormat('0%');
  });
  sh.getRange('M12').setValue('All 8 done (full days)').setFontWeight('bold');
  sh.getRange('N12').setFormula(`=COUNTIFS($J$2:$J,8,${rng})`);
  sh.getRange('M13').setValue('Average habits done per day').setFontWeight('bold');
  sh.getRange('N13').setFormula(`=IFERROR(SUMIFS($J$2:$J,${rng})/($O$2-$N$2+1),0)`).setNumberFormat('0.0');
  sh.getRange('M14').setValue('Change From / To (yellow) to see any period.').setFontStyle('italic');
  sh.setColumnWidth(13, 330);
  return sh;
}
function readHabits_(n) {
  const sh = habitSheet_(), last = sh.getLastRow();
  if (last < 2) return [];
  const v = sh.getRange(2, 1, last - 1, 11).getDisplayValues().filter(r => r[0]);
  return v.slice(-n).map(r => ({ date: r[0], marks: r.slice(1, 9).map(c => c === '✓' || c === '✗' ? c : '·').join(''), note: r[10] }));
}
function saveHabit_(b) {
  const date = String(b.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: 'bad date' };
  const marks = HABITS.map((h, i) => { const m = String((b.marks || '')[i] || ''); return m === '✓' || m === '✗' ? m : ''; });
  const sh = habitSheet_(), last = sh.getLastRow();
  let row = 0;
  if (last >= 2) {
    const dates = sh.getRange(2, 1, last - 1, 1).getDisplayValues();
    for (let i = 0; i < dates.length; i++) if (dates[i][0] === date) { row = i + 2; break; }
  }
  if (!row) {
    row = Math.max(2, last + 1);
    const [y, m, d] = date.split('-').map(Number);
    sh.getRange(row, 1).setValue(new Date(y, m - 1, d));
  }
  sh.getRange(row, 2, 1, 8).setValues([marks]);
  if (b.note != null) sh.getRange(row, 11).setValue(String(b.note).slice(0, 300));
  return { ok: true };
}

/* ---------------- diabetes log ---------------- */
// Columns: Date | Time | Type | Reading (mg/dL) | Note.  Averages for any date range on the right.
/* ---------------- social-media drafts ---------------- */
function socialSheet_() {
  const ss = ss_();
  let sh = ss.getSheetByName(SOCIAL_TAB);
  if (sh) return sh;
  sh = ss.insertSheet(SOCIAL_TAB);
  sh.getRange(1, 1, 1, 7).setValues([['Saved on', 'Draft date', 'Platform', 'Topic', 'Source', 'Post text', 'Posted?']])
    .setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1); sh.setColumnWidth(4, 200); sh.setColumnWidth(5, 220); sh.setColumnWidth(6, 520);
  sh.getRange('F2:F2000').setWrap(true).setVerticalAlignment('top');
  sh.getRange('G2:G2000').insertCheckboxes();
  return sh;
}
function savePost_(b) {
  const text = String(b.text || '').trim();
  if (!text) return { ok: false, error: 'empty post' };
  const sh = socialSheet_(), now = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm');
  sh.insertRowAfter(1);   // newest on top
  sh.getRange(2, 1, 1, 6).setValues([[now, String(b.date || ''), String(b.platform || ''), String(b.topic || ''),
    String(b.source || ''), text]]);
  sh.getRange(2, 7).insertCheckboxes();
  return { ok: true, saved: now };
}
function readPosts_(n) {
  const sh = socialSheet_(), last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, Math.min(n, last - 1), 7).getDisplayValues().filter(r => r[5])
    .map(r => ({ saved: r[0], date: r[1], platform: r[2], topic: r[3], source: r[4], text: r[5], posted: r[6] === 'TRUE' }));
}

function sugarSheet_() {
  const ss = ss_();
  let sh = ss.getSheetByName(SUGAR_TAB);
  if (sh) return sh;
  sh = ss.insertSheet(SUGAR_TAB);
  sh.getRange(1, 1, 1, 5).setValues([['Date', 'Time', 'Type', 'Reading (mg/dL)', 'Note']]).setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1); sh.setColumnWidth(3, 130); sh.setColumnWidth(5, 220);
  sh.getRange('A2:A2000').setNumberFormat('yyyy-mm-dd');
  sh.getRange('C2:C2000').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(SUGAR_TYPES, true).build());
  sh.getRange('H1:L1').setValues([['Averages', 'From', 'To', '', '']]).setFontWeight('bold');
  sh.getRange('I2').setFormula('=TODAY()-29'); sh.getRange('J2').setFormula('=TODAY()');
  sh.getRange('I2:J2').setNumberFormat('yyyy-mm-dd').setBackground('#fff8e1');
  sh.getRange('H3:L3').setValues([['Type', 'Average', 'Readings', 'Lowest', 'Highest']]).setFontWeight('bold');
  const rng = '$A$2:$A,">="&$I$2,$A$2:$A,"<="&$J$2';
  ['All readings'].concat(SUGAR_TYPES).forEach((t, k) => {
    const r = 4 + k, cond = k === 0 ? '' : `,$C$2:$C,"${t}"`;
    sh.getRange(r, 8).setValue(t);
    sh.getRange(r, 9).setFormula(`=IFERROR(ROUND(AVERAGEIFS($D$2:$D,${rng}${cond}),0),"-")`);
    sh.getRange(r, 10).setFormula(`=COUNTIFS(${rng}${cond},$D$2:$D,"<>")`);
    sh.getRange(r, 11).setFormula(`=IFERROR(MINIFS($D$2:$D,${rng}${cond}),"-")`);
    sh.getRange(r, 12).setFormula(`=IFERROR(MAXIFS($D$2:$D,${rng}${cond}),"-")`);
  });
  sh.getRange('H11').setValue('Change From / To (yellow) to see any period.').setFontStyle('italic');
  sh.setColumnWidth(8, 150);
  return sh;
}
/* ---------------- shared YouTube links ---------------- */
// Any YouTube link: videos, Shorts, Live, playlists, channels (@handle, /channel/, /c/, /user/), with or without https://
const YT_RE_ = /(?:https?:\/\/)?(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)\/[^\s)>\]"'”]+/gi;
function ytInfo_(u) {
  u = String(u || '').trim().replace(/[.,;]+$/, '');
  if (!/youtube\.com|youtu\.be/i.test(u)) return null;
  if (!/^https?:/i.test(u)) u = 'https://' + u;
  let m = u.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/))([\w-]{11})/i);
  if (m) return { url: u, id: m[1], key: m[1], kind: 'video' };
  m = u.match(/[?&]list=([\w-]+)/i);
  if (m) return { url: u, id: '', key: 'list:' + m[1], kind: 'playlist' };
  m = u.match(/youtube\.com\/(@[\w.-]+|channel\/[\w-]+|c\/[\w.-]+|user\/[\w.-]+)/i);
  if (m) return { url: u, id: '', key: 'ch:' + m[1].toLowerCase(), kind: 'channel', handle: decodeURIComponent(m[1]) };
  return { url: u, id: '', key: u, kind: 'link' };
}
function docLinks_(el, out) {
  const T = DocumentApp.ElementType, type = el.getType();
  if (type === T.TEXT) {
    const t = el.asText(), s = t.getText(), idx = t.getTextAttributeIndices();
    idx.forEach((st, k) => { const u = t.getLinkUrl(st); if (u) out.push({ url: u, label: s.slice(st, k + 1 < idx.length ? idx[k + 1] : s.length).trim() }); });
    (s.match(YT_RE_) || []).forEach(u => out.push({ url: u, label: '' }));
    return;
  }
  if (T.RICH_LINK && type === T.RICH_LINK) { const r = el.asRichLink(); out.push({ url: r.getUrl(), label: r.getTitle() || '' }); return; }
  if (el.getNumChildren) for (let i = 0; i < el.getNumChildren(); i++) docLinks_(el.getChild(i), out);
}
function ytTitle_(url, id) {
  const P = props_(), key = 'yt_' + id, have = P.getProperty(key);
  if (have) return have;
  try {
    const r = UrlFetchApp.fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(url), { muteHttpExceptions: true });
    if (r.getResponseCode() === 200) {
      const j = JSON.parse(r.getContentText()), t = (j.title || '') + (j.author_name ? ' · ' + j.author_name : '');
      if (t) { P.setProperty(key, t.slice(0, 300)); return t; }
    }
  } catch (err) {}
  return '';
}
function videoDocTabs_() {
  const doc = DocumentApp.openById((VIDEO_DOC.match(/[-\w]{25,}/) || [VIDEO_DOC])[0]);
  const all = [], walk = tabs => tabs.forEach(t => { all.push(t); walk(t.getChildTabs()); });
  walk(doc.getTabs());
  return { doc: doc, tabs: all };
}
function readVideos_() {
  if (!VIDEO_DOC) return { tabs: [], saved: [] };
  const d = videoDocTabs_(), saved = readSavedVideos_(), byKey = {};
  saved.forEach(s => { byKey[s.key] = s; });
  const tabs = d.tabs.map((t, i) => {
    const raw = []; docLinks_(t.asDocumentTab().getBody(), raw);
    const seen = {}, links = [];
    raw.forEach(x => {
      const y = ytInfo_(x.url); if (!y || seen[y.key]) return; seen[y.key] = 1;
      const s = byKey[y.key], lab = /^(https?:|www\.|youtu)/i.test(x.label) ? '' : x.label;
      const title = y.kind === 'video' ? (ytTitle_(y.url, y.id) || lab || 'YouTube video')
        : y.kind === 'channel' ? (lab || y.handle) + ' (channel)'
        : y.kind === 'playlist' ? (lab || 'YouTube playlist') : (lab || y.url);
      links.push({ url: y.url, id: y.id, key: y.key, kind: y.kind, label: lab, title: title, saved: !!s, note: s ? s.note : '' });
    });
    return { title: t.getTitle(), order: i, url: 'https://docs.google.com/document/d/' + d.doc.getId() + '/edit?tab=' + t.getId(), links: links };
  }).filter(t => t.links.length).reverse();             // newest tab (added last) first
  return { doc: d.doc.getName(), tabs: tabs, saved: saved };
}
function testVideos() {
  const d = videoDocTabs_();
  Logger.log(d.doc.getName() + ': ' + d.tabs.length + ' tabs in the doc');
  d.tabs.forEach(t => {
    const body = t.asDocumentTab().getBody(), raw = []; docLinks_(body, raw);
    const yt = raw.filter(x => ytInfo_(x.url));
    Logger.log('• ' + t.getTitle() + ': ' + body.getText().length + ' characters, ' + raw.length + ' links, ' + yt.length + ' YouTube. First: ' +
      raw.slice(0, 5).map(x => x.url).join(' | '));
  });
  const v = readVideos_();
  Logger.log(v.tabs.length + ' tabs with YouTube links; newest: ' + JSON.stringify(v.tabs[0] || {}).slice(0, 800));
}
function videoSheet_() {
  const ss = ss_();
  let sh = ss.getSheetByName(VIDEO_TAB);
  if (sh) return sh;
  sh = ss.insertSheet(VIDEO_TAB);
  sh.getRange(1, 1, 1, 7).setValues([['Saved on', 'Doc tab (week)', 'Title', 'Link', 'My note', 'Watched?', 'Key']])
    .setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1); sh.setColumnWidth(2, 160); sh.setColumnWidth(3, 340); sh.setColumnWidth(4, 260); sh.setColumnWidth(5, 340);
  sh.getRange('F2:F2000').insertCheckboxes(); sh.hideColumns(7);
  // move earlier ★ saves (rows "yyyy-MM-dd HH:mm | tab | title | youtube link | note | ✓ | key") out of the Videos tab
  const old = ss.getSheetByName(OLD_VIDEO_TAB);
  if (old && old.getLastRow() > 1) {
    const v = old.getRange(1, 1, old.getLastRow(), 7).getValues(), keep = [];
    for (let r = v.length - 1; r >= 1; r--) {
      const a = v[r][0], when = a instanceof Date ? Utilities.formatDate(a, 'Asia/Kolkata', 'yyyy-MM-dd HH:mm') : String(a);
      if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(when) && /youtu/i.test(String(v[r][3])) && String(v[r][6])) {
        keep.unshift([when, v[r][1], v[r][2], v[r][3], v[r][4], v[r][5] === true, v[r][6]]); old.deleteRow(r + 1);
      }
    }
    if (keep.length) { sh.getRange(2, 1, keep.length, 7).setValues(keep); }
    if (String(old.getRange(1, 1).getValue()) === 'Saved on' && String(old.getRange(1, 4).getValue()) === 'Link')
      old.getRange(1, 1, 1, 7).clearContent().setFontWeight('normal').setBackground(null);   // our old header row
    try { old.showColumns(7); } catch (err) {}
  }
  return sh;
}

/* ---------------- YouTube making workflow (your steps in the Videos tab) ----------------
 * The steps are the cells below the cell that says "Workflow to make YT video". Ticks are kept by the script
 * (they do not change your tab); "Video finished" writes one row to YT_Workflow_Log and clears the ticks. */
function readYtFlow_() {
  const sh = ss_().getSheetByName(OLD_VIDEO_TAB);
  if (!sh) throw new Error('no "' + OLD_VIDEO_TAB + '" tab');
  const v = sh.getDataRange().getDisplayValues();
  let r0 = -1, c0 = -1;
  for (let r = 0; r < v.length && r0 < 0; r++)
    for (let c = 0; c < v[r].length; c++) if (/workflow/i.test(v[r][c])) { r0 = r; c0 = c; break; }
  if (r0 < 0) throw new Error('no cell with "Workflow to make YT video" in the ' + OLD_VIDEO_TAB + ' tab');
  const steps = []; let blank = 0;
  for (let r = r0 + 1; r < v.length && blank < 3 && steps.length < 80; r++) {
    let t = String(v[r][c0] || '').trim();
    if (/^\d+[.)]?$/.test(t) && v[r][c0 + 1]) t = t + ' ' + String(v[r][c0 + 1]).trim();   // number in one cell, text in the next
    if (!t && v[r][c0 + 1]) t = String(v[r][c0 + 1]).trim();
    if (!t) { blank++; continue; }
    blank = 0; steps.push(t);
  }
  const st = JSON.parse(props_().getProperty('YTFLOW') || '{}');
  return { title: String(v[r0][c0]).trim(), steps: steps, done: st.done || {}, video: st.video || '', started: st.started || '' };
}
function ytStep_(b) {
  const st = JSON.parse(props_().getProperty('YTFLOW') || '{}');
  st.done = st.done || {};
  const now = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'dd MMM HH:mm');
  if (b.video !== undefined) st.video = String(b.video || '').slice(0, 200);
  if (b.step) { if (b.on) st.done[b.step] = now; else delete st.done[b.step]; }
  if (!st.started) st.started = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
  props_().setProperty('YTFLOW', JSON.stringify(st));
  return { ok: true, done: st.done, video: st.video };
}
function ytFinish_(b) {
  const f = readYtFlow_(), ss = ss_();
  let sh = ss.getSheetByName(YT_LOG_TAB);
  if (!sh) {
    sh = ss.insertSheet(YT_LOG_TAB);
    sh.getRange(1, 1, 1, 5).setValues([['Finished on', 'Video', 'Started', 'Steps done', 'Steps and dates']]).setFontWeight('bold').setBackground('#e8eefc');
    sh.setFrozenRows(1); sh.setColumnWidth(2, 260); sh.setColumnWidth(5, 600);
  }
  const done = f.steps.filter(s => f.done[s]);
  sh.insertRowAfter(1);
  sh.getRange(2, 1, 1, 5).setValues([[Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm'), String(b.video || f.video || ''),
    f.started, done.length + ' of ' + f.steps.length, done.map(s => s + ' (' + f.done[s] + ')').join('\n')]]);
  props_().deleteProperty('YTFLOW');
  return { ok: true };
}

/* ---------------- jobs you applied for (Job_Appl tab) ---------------- */
const JOB_FIELDS_ = [['deadline', /last\s*date|deadline|closing/i], ['applied', /applied|date|when/i], ['post', /post|position|title|job|role|designation/i],
  ['institution', /institut|organi[sz]|universit|college|company|employer|department/i], ['location', /locat|place|city|state|country/i],
  ['pay', /pay|salary|stipend|scale|ctc/i], ['url', /link|url|web|advert/i], ['type', /type|category|kind/i], ['age', /age/i],
  ['status', /status|stage/i], ['source', /source|found/i]];
function jobMap_(sh) {
  const n = Math.max(1, Math.min(3, sh.getLastRow())), w = Math.max(1, sh.getLastColumn());
  const v = sh.getRange(1, 1, n, w).getDisplayValues();
  let best = null;
  v.forEach((row, r) => {
    const m = {}; let hits = 0;
    row.forEach((h, c) => { const f = JOB_FIELDS_.find(x => x[1].test(h) && m[x[0]] === undefined); if (f && String(h).trim()) { m[f[0]] = c; hits++; } });
    if (hits >= 2 && (!best || hits >= best.hits)) best = { map: m, hits: hits, row: r + 1 };
  });
  if (best) return best;
  const d = {}; ['applied', 'post', 'institution', 'location', 'pay', 'deadline', 'url', 'status'].forEach((k, i) => d[k] = i);
  return { map: d, hits: 0, row: 3, fallback: true };
}
function saveApplied_(b) {
  const sh = ss_().getSheetByName(JOB_TAB);
  if (!sh) return { ok: false, error: 'no "' + JOB_TAB + '" tab in the sheet' };
  const m = jobMap_(sh).map, j = b.job || {};
  const val = { applied: Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd'), post: j.post || '', institution: j.institution || j.organisation || '',
    location: j.location || j.state || j.scope || '', pay: j.pay || '', deadline: j.deadline || '', url: j.url || '', type: j.type || j.scope || '',
    age: j.age || '', status: 'Applied', source: 'Morning Brief' };
  const width = Math.max(sh.getLastColumn(), Math.max.apply(null, Object.values(m)) + 1);
  const row = new Array(width).fill('');
  Object.keys(m).forEach(k => { if (val[k] !== undefined) row[m[k]] = val[k]; });
  sh.insertRowAfter(3);
  if (sh.getLastRow() >= 5) sh.getRange(5, 1, 1, width).copyTo(sh.getRange(4, 1, 1, width), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  sh.getRange(4, 1, 1, width).setValues([row]);
  return { ok: true, row: 4 };
}
function readApplied_() {
  const sh = ss_().getSheetByName(JOB_TAB);
  if (!sh || sh.getLastRow() < 4) return [];
  const m = jobMap_(sh).map, n = Math.min(400, sh.getLastRow() - 3);
  return sh.getRange(4, 1, n, sh.getLastColumn()).getDisplayValues()
    .map(r => ({ url: m.url !== undefined ? r[m.url] : '', post: m.post !== undefined ? r[m.post] : '', date: m.applied !== undefined ? r[m.applied] : '' }))
    .filter(x => x.url || x.post);
}

/* ---------------- daily expenses into Transactions_20 ("Money spent", column E) ----------------
 * Same method as the earnings: a new row is inserted above row 5 (format + dropdowns copied from the row below),
 * the amount goes in the "Money spent" column (found by its heading, else column E). If the tab also has
 * Description / Category / Date headings in that header row, those are filled too. Past expenses are not read back. */
const ymd_ = d => Utilities.formatDate(d, 'Asia/Kolkata', 'yyyy-MM-dd');
function expCols_(sh) {
  const v = sh.getRange(1, 1, Math.min(15, Math.max(1, sh.getLastRow())), Math.max(1, sh.getLastColumn())).getDisplayValues();
  let h = -1, amt = -1;
  for (let r = 0; r < v.length && h < 0; r++) { const a = v[r].findIndex(x => /^money\s*spent/i.test(String(x).trim())); if (a >= 0) { h = r; amt = a; } }
  if (h < 0) { h = EXP_ROW - 2; amt = EXP_AMT_COL - 1; }
  const col = re => (v[h] || []).findIndex((x, c) => c !== amt && re.test(String(x).trim()));
  return { amt: amt, desc: col(/^(desc|particular|detail|item|remark|note|spent\s*on)/i), cat: col(/^(categ|head|type|purpose)/i), date: col(/^date/i) };
}
function readExpenses_() {                              // no past expenses any more: only the category list for the dropdown
  return { entries: [], cats: expCategories_() };
}
function expCategories_() {
  const sh = ss_().getSheetByName(EXP_CAT_TAB);
  if (!sh) return [];
  const v = sh.getRange(1, EXP_CAT_COL, Math.min(300, Math.max(1, sh.getLastRow())), 1).getDisplayValues().map(r => String(r[0]).trim());
  const seen = {};
  return v.filter(x => x && !/^(categor|total|sum|grand|head)/i.test(x) && !/^[-\d.,₹ ]+$/.test(x) && !seen[x] && (seen[x] = 1));
}
function addExpense_(b) {
  const amount = Number(b.amount);
  if (!amount) return { ok: false, error: 'amount missing' };
  const sh = ss_().getSheetByName(EXP_TAB);
  if (!sh) return { ok: false, error: 'no "' + EXP_TAB + '" tab' };
  const c = expCols_(sh), W = sh.getMaxColumns();
  sh.insertRowBefore(EXP_ROW);
  const below = sh.getRange(EXP_ROW + 1, 1, 1, W), row = sh.getRange(EXP_ROW, 1, 1, W);
  below.copyTo(row, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  below.copyTo(row, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
  sh.getRange(EXP_ROW, c.amt + 1).setValue(amount);
  if (c.desc >= 0 && b.desc) sh.getRange(EXP_ROW, c.desc + 1).setValue(String(b.desc));
  if (c.cat >= 0 && b.cat) sh.getRange(EXP_ROW, c.cat + 1).setValue(String(b.cat));
  if (c.date >= 0) { const p = String(b.date || ymd_(new Date())).split('-').map(Number); sh.getRange(EXP_ROW, c.date + 1).setValue(new Date(p[0], p[1] - 1, p[2])); }
  SpreadsheetApp.flush();
  return { ok: true, row: EXP_ROW, col: c.amt + 1 };
}

/* ---------------- daily earnings into Transactions_20 ----------------
 * Same idea as the expenses: the amount goes in "NET earning" and the head in "Means of Earning" (the dropdown),
 * in that day's rows. Your formulas in 1st_Jan_2026_Onward add them up; nothing else in the sheet is changed. */
function earn20Table_() {
  const sh = ss_().getSheetByName(EARN_IN_TAB);
  if (!sh) throw new Error('no "' + EARN_IN_TAB + '" tab');
  const v = sh.getDataRange().getValues();
  let h = -1, amt = -1, means = -1;
  for (let r = 0; r < Math.min(15, v.length) && h < 0; r++) {
    const a = v[r].findIndex(x => /^net\s*earn/i.test(String(x).trim()));
    if (a >= 0) { h = r; amt = a; means = v[r].findIndex(x => /^means/i.test(String(x).trim())); }
  }
  if (h < 0) h = EARN_ROW - 2;                          // header not found: assume the row above row 5
  if (means < 0) means = amt + 1;
  const counts = v[0].map(() => 0);
  for (let r = h + 1; r < Math.min(v.length, h + 400); r++) v[r].forEach((x, c) => { if (x instanceof Date) counts[c]++; });
  let dc = counts.indexOf(Math.max.apply(null, counts)); if (counts[dc] === 0) dc = -1;
  const blocks = [];
  if (dc >= 0) {
    for (let r = h + 1; r < v.length; r++)
      if (v[r][dc] instanceof Date) { if (blocks.length) blocks[blocks.length - 1].end = r - 1; blocks.push({ date: ymd_(v[r][dc]), start: r, end: r }); }
    if (blocks.length) blocks[blocks.length - 1].end = Math.max(blocks[blocks.length - 1].start, v.length - 1);
  }
  return { sh: sh, v: v, h: h, amt: amt, means: means, dc: dc, blocks: blocks };
}
function earnMeans_(t) {
  const seen = {}, out = [];
  const add = x => { x = String(x || '').trim(); if (x && !seen[x]) { seen[x] = 1; out.push(x); } };
  try {                                                  // the dropdown's own list
    for (let r = t.h + 2; r <= Math.min(t.v.length, t.h + 40) && !out.length; r++) {
      const dv = t.sh.getRange(r, t.means + 1).getDataValidation(); if (!dv) continue;
      const ty = dv.getCriteriaType(), cv = dv.getCriteriaValues();
      if (ty === SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) cv[0].forEach(add);
      else if (ty === SpreadsheetApp.DataValidationCriteria.VALUE_IN_RANGE) cv[0].getDisplayValues().forEach(row => row.forEach(add));
    }
  } catch (e) {}
  if (!out.length) for (let r = t.h + 1; r < t.v.length; r++) add(t.v[r][t.means]);   // fall back to the names already used
  return out.filter(x => !/^(means|total|sum)/i.test(x));
}
// a "Date" heading in the same header row as "NET earning", if there is one (0-based column, or -1)
function earnDateCol_(t) { return t.v[t.h].findIndex(x => /^date/i.test(String(x).trim())); }
function readEarn20_(days) {
  const t = earn20Table_(), dcol = earnDateCol_(t), out = [];
  for (let r = EARN_ROW - 1; r < t.v.length && out.length < 15; r++) {       // newest rows are at the top
    const a = t.v[r][EARN_AMT_COL - 1]; if (a === '' || a === null) continue;
    const d = dcol >= 0 && t.v[r][dcol] instanceof Date ? ymd_(t.v[r][dcol]) : '';
    out.push({ date: d, amount: Number(a) || 0, means: String(t.v[r][EARN_MEANS_COL - 1] || '') });
  }
  t.means = EARN_MEANS_COL - 1;
  return { tab: EARN_IN_TAB, entries: out, means: earnMeans_(t) };
}
// Inserts a new row above row 5 (it becomes row 5), with the format and dropdown of the row below,
// puts the amount in column O and the means in column P (and today's date if the tab has a "Date" column).
function addEarn20_(b) {
  const amount = Number(b.amount), means = String(b.means || '').trim();
  if (!amount) return { ok: false, error: 'amount missing' };
  if (!means) return { ok: false, error: 'choose the means of earning' };
  const sh = ss_().getSheetByName(EARN_IN_TAB);
  if (!sh) return { ok: false, error: 'no "' + EARN_IN_TAB + '" tab' };
  const W = sh.getMaxColumns();
  sh.insertRowBefore(EARN_ROW);
  const below = sh.getRange(EARN_ROW + 1, 1, 1, W), row = sh.getRange(EARN_ROW, 1, 1, W);
  below.copyTo(row, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  below.copyTo(row, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
  sh.getRange(EARN_ROW, EARN_AMT_COL).setValue(amount);
  sh.getRange(EARN_ROW, EARN_MEANS_COL).setValue(means);
  try {
    const t = earn20Table_(), dcol = earnDateCol_(t);
    if (dcol >= 0) { const p = String(b.date || ymd_(new Date())).split('-').map(Number); sh.getRange(EARN_ROW, dcol + 1).setValue(new Date(p[0], p[1] - 1, p[2])); }
  } catch (e) {}
  SpreadsheetApp.flush();
  return { ok: true, row: EARN_ROW, earn: readEarn20_(45) };
}

/* ---------------- earnings (Income table in 1st_Jan_2026_Onward) ----------------
 * Finds the cell "Income", the header row with "Planned / Actual / Diff." below it, the "Totals" row, and the
 * income heads under it (read only; you keep editing the sheet as before). */
function earnTable_() {
  const sh = ss_().getSheetByName(EARN_TAB);
  if (!sh) throw new Error('no "' + EARN_TAB + '" tab');
  const v = sh.getDataRange().getDisplayValues();
  let r0 = -1, c0 = -1;
  for (let r = 0; r < Math.min(v.length, 60) && r0 < 0; r++)
    for (let c = 0; c < v[r].length; c++) if (/^income$/i.test(String(v[r][c]).trim())) { r0 = r; c0 = c; break; }
  if (r0 < 0) throw new Error('no "Income" heading in ' + EARN_TAB);
  let h = -1, cp = -1, ca = -1, cd = -1;
  for (let r = r0; r < Math.min(v.length, r0 + 6) && h < 0; r++) {
    const row = v[r].map(x => String(x).trim());
    const p = row.findIndex((x, c) => c > c0 && /^planned/i.test(x));
    if (p >= 0) { h = r; cp = p; ca = row.findIndex((x, c) => c > c0 && /^actual/i.test(x)); cd = row.findIndex((x, c) => c > c0 && /^diff/i.test(x)); }
  }
  if (h < 0) throw new Error('no "Planned" heading under Income in ' + EARN_TAB);
  let net = '';
  for (let r = r0; r < h + 1; r++) for (let c = c0; c < v[r].length; c++)
    if (/net\s*total/i.test(v[r][c])) { for (let k = c + 1; k < v[r].length; k++) if (String(v[r][k]).trim()) { net = v[r][k]; break; } }
  const rows = []; let totals = null, blank = 0;
  for (let r = h + 1; r < v.length && blank < 3 && rows.length < 80; r++) {
    const name = String(v[r][c0] || '').trim() || String(v[r][c0 + 1] || '').trim();
    const o = { name: name, planned: cp >= 0 ? v[r][cp] : '', actual: ca >= 0 ? v[r][ca] : '', diff: cd >= 0 ? v[r][cd] : '', row: r + 1 };
    if (!name && !o.planned && !o.actual) { blank++; continue; }
    blank = 0;
    if (/^totals?$/i.test(name)) { totals = o; continue; }
    if (!totals && !name) { totals = o; continue; }       // a totals row without a label, right under the header
    if (name) rows.push(o);
  }
  return { sh: sh, ca: ca, net: net, totals: totals, rows: rows };
}
function readEarnings_() {
  const t = earnTable_();
  const strip = o => o && { name: o.name, planned: o.planned, actual: o.actual, diff: o.diff };
  return { tab: EARN_TAB, net: t.net, totals: strip(t.totals), rows: t.rows.map(strip), log: readEarnLog_(15) };
}
function earnLogSheet_() {
  const ss = ss_(); let sh = ss.getSheetByName(EARN_LOG);
  if (sh) return sh;
  sh = ss.insertSheet(EARN_LOG);
  sh.getRange(1, 1, 1, 6).setValues([['Date', 'Income head', 'Amount', 'Note', 'Added to Actual?', 'Saved at']]).setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1); sh.setColumnWidth(2, 200); sh.setColumnWidth(4, 260);
  return sh;
}
function readEarnLog_(n) {
  const sh = earnLogSheet_(), last = sh.getLastRow();
  if (last < 2) return [];
  const k = Math.min(n, last - 1);
  return sh.getRange(last - k + 1, 1, k, 5).getValues().reverse()
    .map(r => ({ date: r[0] instanceof Date ? ymd_(r[0]) : String(r[0]), head: String(r[1]), amount: Number(r[2]) || 0, note: String(r[3] || ''), added: String(r[4] || '') }));
}
// Adds one day's earning: listed in Earn_Log, and added to the head's "Actual" cell when that cell is a plain number
// (if Actual is a formula, the formula is left alone and the amount is only listed in Earn_Log).
function addEarning_(b) {
  const amount = Number(b.amount);
  if (!amount) return { ok: false, error: 'amount missing' };
  const head = String(b.head || '').trim(), day = String(b.date || ymd_(new Date()));
  const t = earnTable_(), row = t.rows.find(o => o.name.toLowerCase() === head.toLowerCase());
  if (!row) return { ok: false, error: 'income head "' + head + '" not found in ' + EARN_TAB };
  let added = 'no (Actual is a formula)';
  if (t.ca >= 0) {
    const cell = t.sh.getRange(row.row, t.ca + 1);
    if (!cell.getFormula()) {
      const old = Number(String(cell.getValue()).replace(/[^\d.\-]/g, '')) || 0;
      cell.setValue(Math.round((old + amount) * 100) / 100);
      added = 'yes';
    }
  } else added = 'no (no Actual column)';
  const p = day.split('-').map(Number);
  earnLogSheet_().appendRow([new Date(p[0], p[1] - 1, p[2]), row.name, amount, String(b.note || ''), added, new Date()]);
  SpreadsheetApp.flush();
  return { ok: true, added: added, earn: readEarnings_() };
}

/* ---------------- daily health: walk steps, water, sleep, medicine (Health_Daily tab) ---------------- */
const SLEEP_COLS = ['Slept at', 'Woke at', 'Sleep (hours)'];   // the night BEFORE the row's date
function sleepHours_(a, b) {
  const t = x => { const m = String(x || '').match(/^(\d{1,2}):(\d{2})/); return m ? (+m[1]) * 60 + (+m[2]) : null; };
  const x = t(a), y = t(b);
  if (x === null || y === null) return '';
  return Math.round((((y - x) % 1440 + 1440) % 1440) / 60 * 100) / 100;
}
function hhmm_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Kolkata', 'HH:mm');
  const m = String(v || '').match(/^(\d{1,2}):(\d{2})/); return m ? ('0' + m[1]).slice(-2) + ':' + m[2] : '';
}
function healthSheet_() {
  const ss = ss_();
  let sh = ss.getSheetByName(HEALTH_TAB);
  if (sh) return sh;
  sh = ss.insertSheet(HEALTH_TAB);
  sh.getRange(1, 1, 1, 8 + MEDS.length).setValues([['Date', 'Walk steps', 'Water (litres)'].concat(SLEEP_COLS, MEDS, ['Note', 'Updated'])])
    .setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1); sh.setColumnWidth(7 + MEDS.length, 300);
  sh.getRange('D2:E2000').setNumberFormat('@');
  return sh;
}
function readHealth_(n) {
  const sh = healthSheet_(), last = sh.getLastRow(), w = sh.getLastColumn();
  if (last < 2) return { meds: MEDS, rows: [] };
  const head = sh.getRange(1, 1, 1, w).getDisplayValues()[0];
  const rows = sh.getRange(2, 1, last - 1, w).getValues().map(r => {
    const o = { date: r[0] instanceof Date ? ymd_(r[0]) : String(r[0]), steps: Number(r[1]) || 0, water: Number(r[2]) || 0, meds: {}, note: '',
                slept: '', woke: '', sleep: 0 };
    head.forEach((h, c) => { if (MEDS.indexOf(h) >= 0) o.meds[h] = r[c] === true || /^(yes|true|✓)/i.test(String(r[c])); if (h === 'Note') o.note = String(r[c] || '');
      if (h === 'Slept at') o.slept = hhmm_(r[c]); if (h === 'Woke at') o.woke = hhmm_(r[c]); if (h === 'Sleep (hours)') o.sleep = Number(r[c]) || 0; });
    return o;
  }).filter(o => /^\d{4}-\d{2}-\d{2}$/.test(o.date));
  rows.sort((a, b) => a.date < b.date ? 1 : -1);
  return { meds: MEDS, rows: rows.slice(0, n) };
}
function saveHealth_(b) {
  const sh = healthSheet_(), day = String(b.date || ymd_(new Date()));
  let head = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  SLEEP_COLS.forEach((h, k) => { if (head.indexOf(h) < 0) {          // older tabs: add the sleep columns after "Water (litres)"
    const c = 4 + k; if (c <= sh.getLastColumn()) sh.insertColumnBefore(c);
    sh.getRange(1, c).setValue(h).setFontWeight('bold').setBackground('#e8eefc');
    if (k < 2) sh.getRange(2, c, Math.max(1, sh.getMaxRows() - 1), 1).setNumberFormat('@');
    head = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0]; } });
  MEDS.forEach(m => { if (head.indexOf(m) < 0) { const c = head.indexOf('Note') + 1 || head.length + 1; sh.insertColumnBefore(c); sh.getRange(1, c).setValue(m).setFontWeight('bold').setBackground('#e8eefc'); head = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0]; } });
  const last = sh.getLastRow();
  let row = 0;
  if (last > 1) sh.getRange(2, 1, last - 1, 1).getValues().forEach((r, i) => { const d = r[0] instanceof Date ? ymd_(r[0]) : String(r[0]); if (d === day) row = i + 2; });
  if (!row) { sh.insertRowAfter(1); row = 2; const p = day.split('-').map(Number); sh.getRange(2, 1).setValue(new Date(p[0], p[1] - 1, p[2])).setNumberFormat('yyyy-mm-dd'); }
  const set = (h, v) => { const c = head.indexOf(h); if (c >= 0) sh.getRange(row, c + 1).setValue(v); };
  if (b.steps !== undefined && b.steps !== '') set('Walk steps', Number(b.steps) || 0);
  if (b.water !== undefined && b.water !== '') set('Water (litres)', Number(b.water) || 0);
  if (b.slept !== undefined || b.woke !== undefined) {
    const cs = head.indexOf('Slept at') + 1, cw = head.indexOf('Woke at') + 1;
    if (cs) sh.getRange(row, cs).setNumberFormat('@').setValue(hhmm_(b.slept));
    if (cw) sh.getRange(row, cw).setNumberFormat('@').setValue(hhmm_(b.woke));
    set('Sleep (hours)', sleepHours_(b.slept, b.woke));
  }
  MEDS.forEach(m => { if (b.meds && m in b.meds) { const c = head.indexOf(m) + 1; sh.getRange(row, c).insertCheckboxes().setValue(!!b.meds[m]); } });
  if (b.note !== undefined) set('Note', String(b.note || ''));
  set('Updated', Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm'));
  return { ok: true, row: row };
}
function readSavedVideos_() {
  const sh = videoSheet_(), last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 7).getDisplayValues().filter(r => r[3])
    .map((r, i) => ({ row: i + 2, saved: r[0], tab: r[1], title: r[2], url: r[3], note: r[4], watched: r[5] === 'TRUE', key: r[6] || r[3] }));
}
function saveVideo_(b) {   // b: {key, url, title, tab, note, on}
  const sh = videoSheet_(), rows = readSavedVideos_(), hit = rows.find(r => r.key === b.key);
  if (!b.on) { if (hit) sh.deleteRow(hit.row); return { ok: true, removed: !!hit }; }
  if (hit) { sh.getRange(hit.row, 5).setValue(String(b.note || '')); return { ok: true, updated: true }; }
  const now = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm');
  sh.insertRowAfter(1);
  sh.getRange(2, 1, 1, 7).setValues([[now, String(b.tab || ''), String(b.title || ''), String(b.url || ''), String(b.note || ''), false, String(b.key || '')]]);
  sh.getRange(2, 6).insertCheckboxes();
  return { ok: true, saved: now };
}

/* ---------------- diet chart (your table in the Diabetes tab) ----------------
 * Found by the weekday names (Sunday ... Saturday) in one column; the header row above them holds the meals
 * (Early-Morning, Morning, Lunch, ...) and then the "Date" columns. Each Date column is one week (Sunday to
 * Saturday): its header becomes "Date: 29 Nov – 05 Dec 2026" and the weekday cells hold what you ate other than
 * the plan. When every Date column is used, a new one is added on the right with the same format. */
const DAYS_ = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function dietTable_() {
  const sh = sugarSheet_(), v = sh.getDataRange().getDisplayValues();
  let r0 = -1, c0 = -1;
  for (let r = 0; r < v.length && r0 < 0; r++)
    for (let c = 0; c < v[r].length; c++) if (String(v[r][c]).trim().toLowerCase() === 'sunday') { r0 = r; c0 = c; break; }
  if (r0 < 0) throw new Error('diet chart not found (no "Sunday" cell in the ' + SUGAR_TAB + ' tab)');
  let h = r0 - 1;
  while (h >= 0 && !String(v[h][c0 + 1] || '').trim()) h--;
  if (h < 0) throw new Error('diet chart header row not found');
  const rows = {};
  for (let r = r0; r < Math.min(v.length, r0 + 12); r++) {
    const d = DAYS_.find(x => String(v[r][c0]).trim().toLowerCase().startsWith(x.toLowerCase().slice(0, 3)));
    if (d && rows[d] === undefined) rows[d] = r;
  }
  const meals = [], dates = [];
  for (let c = c0 + 1; c < v[h].length; c++) {
    const t = String(v[h][c]).trim();
    if (/^date/i.test(t)) dates.push(c);
    else if (t && !dates.length) meals.push(c);
    else if (!t && dates.length) break;
  }
  return { sh: sh, v: v, h: h, c0: c0, rows: rows, meals: meals, dates: dates };
}
function weekLabel_(d) {
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay()), e = new Date(s.getTime() + 6 * 864e5);
  const f = (x, p) => Utilities.formatDate(x, 'Asia/Kolkata', p);
  return 'Date: ' + f(s, 'dd MMM') + ' – ' + f(e, 'dd MMM yyyy');
}
function parseDay_(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date();
}
function dietColFor_(t, d, create) {
  const lab = weekLabel_(d);
  for (const c of t.dates) if (String(t.v[t.h][c]).trim() === lab) return c;
  if (!create) return -1;
  for (const c of t.dates)                                     // first unused "Date" column
    if (String(t.v[t.h][c]).trim().toLowerCase() === 'date') { t.sh.getRange(t.h + 1, c + 1).setValue(lab); return c; }
  const last = t.dates.length ? t.dates[t.dates.length - 1] : t.meals[t.meals.length - 1];   // all used: add one
  t.sh.insertColumnAfter(last + 1);
  const n = last + 1, top = t.h + 1, h = Math.max.apply(null, Object.values(t.rows)) - t.h + 1;
  t.sh.getRange(top, last + 1, h, 1).copyTo(t.sh.getRange(top, n + 1, h, 1), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  t.sh.setColumnWidth(n + 1, t.sh.getColumnWidth(last + 1));
  t.sh.getRange(top, n + 1).setValue(lab);
  return n;
}
function readDiet_() {
  const t = dietTable_(), today = new Date(), day = DAYS_[today.getDay()];
  const plan = {};
  Object.keys(t.rows).forEach(d => { plan[d] = t.meals.map(c => String(t.v[t.rows[d]][c] || '')); });
  const col = dietColFor_(t, today, false), week = {};
  if (col >= 0) Object.keys(t.rows).forEach(d => { const x = String(t.v[t.rows[d]][col] || '').trim(); if (x) week[d] = x; });
  return { meals: t.meals.map(c => String(t.v[t.h][c]).trim()), plan: plan, today: day, week: week,
           weekLabel: weekLabel_(today), columns: t.dates.length };
}
function saveDiet_(b) {
  const t = dietTable_(), d = parseDay_(b.date), day = DAYS_[d.getDay()];
  if (t.rows[day] === undefined) return { ok: false, error: day + ' row not found in the diet chart' };
  const col = dietColFor_(t, d, true);
  const text = String(b.text || '').trim();
  t.sh.getRange(t.rows[day] + 1, col + 1).setValue(text).setWrap(true).setVerticalAlignment('top');
  return { ok: true, day: day, week: weekLabel_(d), column: t.sh.getRange(1, col + 1).getA1Notation().replace(/\d+/, '') };
}

function readSugar_(n) {
  const sh = sugarSheet_(), last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 5).getDisplayValues().filter(r => r[0] && r[3]).slice(-n)
    .map(r => ({ date: r[0], time: r[1], type: r[2], value: r[3], note: r[4] }));
}
function addSugar_(b) {
  const v = Number(b.value), date = String(b.date || '').slice(0, 10);
  if (!(v > 20 && v < 700)) return { ok: false, error: 'reading should be in mg/dL (20–700)' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: 'bad date' };
  const [y, m, d] = date.split('-').map(Number);
  const type = SUGAR_TYPES.indexOf(b.type) >= 0 ? b.type : 'Random';
  sugarSheet_().appendRow([new Date(y, m - 1, d), String(b.time || '').slice(0, 5), type, v, String(b.note || '').slice(0, 200)]);
  return { ok: true };
}

/* ---------------- PIs with big grants (refreshed once a month by the GitHub Action) ---------------- */
const PI_TAB = 'PI_Grants';
const PI_HEAD = ['Area', 'PI', 'Email', 'Website', 'Institution', 'Country', 'Grant / funder', 'Amount (approx)', 'In ₹ (approx)',
                 'Ends', 'Remaining', 'Hiring permanent staff?', 'Hiring note / link', 'Source', 'My note'];
const PI_KEYS = ['area', 'pi', 'email', 'website', 'institution', 'country', 'grant', 'amount', 'inr', 'ends', 'remaining', 'hiring', 'hiring_note', 'source'];
function piSheet_() {
  const ss = ss_();
  let sh = ss.getSheetByName(PI_TAB);
  if (sh) return sh;
  sh = ss.insertSheet(PI_TAB);
  sh.getRange(1, 1, 1, PI_HEAD.length).setValues([PI_HEAD]).setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1); sh.setColumnWidth(2, 180); sh.setColumnWidth(7, 260); sh.setColumnWidth(13, 240); sh.setColumnWidth(15, 220);
  sh.getRange('A2:A500').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(['Magnetism & Spintronics', 'AI / ML', 'Quantum computation'], true).build());
  sh.getRange('L2:L500').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(['Yes', 'Postdoc/PhD only', 'Not stated'], true).build());
  sh.getRange('J1').setNote('End of the grant, e.g. 2029 or 2029-06. Leave "Remaining" empty: the page works it out.');
  return sh;
}
function readPis_() {
  const sh = piSheet_(), last = sh.getLastRow();
  const rows = last < 2 ? [] : sh.getRange(2, 1, last - 1, PI_HEAD.length).getDisplayValues()
    .filter(r => String(r[1]).trim()).map(r => { const o = {}; PI_KEYS.forEach((k, i) => o[k] = r[i]); o.note = r[14]; return o; });
  let gov = [];
  const g = govSheet_();
  if (g.getLastRow() >= 2) gov = g.getRange(2, 1, g.getLastRow() - 1, GOV_KEYS.length).getDisplayValues()
    .filter(r => String(r[1]).trim()).map(r => { const o = {}; GOV_KEYS.forEach((k, i) => o[k] = r[i]); return o; });
  const url = ss_().getUrl();
  return { rows: rows, gov: gov, piUrl: url + '#gid=' + sh.getSheetId(), govUrl: url + '#gid=' + g.getSheetId(),
           updated: props_().getProperty('PI_EDITED') || '' };
}
const GOV_TAB = 'Gov_Funds';
const GOV_HEAD = ['Country', 'Programme', 'Field', 'Budget (approx)', 'In ₹ (approx)', 'Period', 'Ends', 'Remaining',
                  'Main institutions / hubs', 'Jobs advertised?', 'Jobs page', 'Official link'];
const GOV_KEYS = ['country', 'programme', 'field', 'amount', 'inr', 'period', 'ends', 'remaining', 'institutions', 'jobs', 'jobs_link', 'link'];
function govSheet_() {
  const ss = ss_();
  let sh = ss.getSheetByName(GOV_TAB);
  if (!sh) { sh = ss.insertSheet(GOV_TAB);
    sh.getRange(1, 1, 1, GOV_HEAD.length).setValues([GOV_HEAD]).setFontWeight('bold').setBackground('#e8eefc');
    sh.setFrozenRows(1); sh.setColumnWidth(2, 260); sh.setColumnWidth(9, 320);
    sh.getRange('C2:C500').setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(['Magnetism & Spintronics', 'AI / ML', 'Quantum', 'Several'], true).build());
    sh.getRange('H2').setNote('Remaining is worked out by the page from "Ends" (e.g. 2031 or 2031-03) if you leave it empty.'); }
  return sh;
}
function writeGov_(rows) {
  const sh = govSheet_();
  const last = sh.getLastRow();
  if (last >= 2) sh.getRange(2, 1, last - 1, GOV_HEAD.length).clearContent();
  const safe = v => { v = String(v == null ? '' : v).slice(0, 600); return /^[=+\-@]/.test(v) ? "'" + v : v; };
  const vals = rows.slice(0, 60).map(o => GOV_KEYS.map(k => safe(o[k])));
  if (vals.length) sh.getRange(2, 1, vals.length, GOV_HEAD.length).setValues(vals);
  return vals.length;
}
// run once: creates the PI_Grants and Gov_Funds tabs (you fill them in) and the 1st-of-month email reminder
function setupGrants() {
  piSheet_(); govSheet_();
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'monthlyGrantReminder').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('monthlyGrantReminder').timeBased().onMonthDay(1).atHour(8).inTimezone('Asia/Kolkata').create();
  Logger.log('PI_Grants and Gov_Funds ready; reminder set for 8 AM on the 1st of every month');
}
function monthlyGrantReminder() {
  const p = readPis_(), me = Session.getEffectiveUser().getEmail();
  MailApp.sendEmail(me, '🔔 Monthly update: PI grants & government funding',
    'It is the 1st of the month: time to update your lists.\n\n' +
    'PI_Grants (' + p.rows.length + ' PIs): ' + p.piUrl + '\n' +
    'Gov_Funds (' + p.gov.length + ' programmes): ' + p.govUrl + '\n\n' +
    'Add new PIs, update amounts / end dates, and remove grants that have ended. The Morning Brief shows them on the Science & career page.');
}
// replaces the list; keeps what you typed in "My note" for PIs that are still on it
function writePis_(rows, date, gov) {
  const sh = piSheet_(), last = sh.getLastRow(), notes = {};
  if (last >= 2) sh.getRange(2, 1, last - 1, PI_HEAD.length).getDisplayValues().forEach(r => { if (r[14]) notes[String(r[1]).toLowerCase()] = r[14]; });
  if (last >= 2) sh.getRange(2, 1, last - 1, PI_HEAD.length).clearContent();
  const safe = v => { v = String(v == null ? '' : v).slice(0, 500); return /^[=+\-@]/.test(v) ? "'" + v : v; };
  const vals = rows.slice(0, 80).map(o => PI_KEYS.map(k => safe(o[k])).concat([notes[String(o.pi || '').toLowerCase()] || '']));
  if (vals.length) sh.getRange(2, 1, vals.length, PI_HEAD.length).setValues(vals);
  props_().setProperty('PI_SCANNED', String(date).slice(0, 10));
  const g = gov && gov.length ? writeGov_(gov) : 0;
  return { ok: true, written: vals.length, gov: g };
}

/* ---------------- daily writing ritual (Google Doc tab) ---------------- */
const R_DATE = /^\s*(\d{1,2})\s*([A-Za-z]{3})[A-Za-z]*\s*,?\s*(\d{4})\s*(\([A-Za-z]+\))?\s*:?/;
function ritualBody_() {
  if (!RITUAL_DOC) throw new Error('RITUAL_DOC is empty: paste your Evening_Rituals doc link at the top of the script');
  const id = (RITUAL_DOC.match(/[-\w]{25,}/) || [RITUAL_DOC])[0];
  const doc = DocumentApp.openById(id);
  const all = [], walk = tabs => tabs.forEach(t => { all.push(t); walk(t.getChildTabs()); });
  walk(doc.getTabs());
  const tab = all.filter(t => t.getTitle().toLowerCase().indexOf(RITUAL_TAB.toLowerCase()) >= 0)[0];
  if (!tab) throw new Error('No tab with "' + RITUAL_TAB + '" in its name');
  return { doc: doc, body: tab.asDocumentTab().getBody(), title: tab.getTitle() };
}
function ritualLabel_(d) {
  const tz = 'Asia/Kolkata';
  return Utilities.formatDate(d, tz, 'ddMMMyyyy') + '(' + Utilities.formatDate(d, tz, 'EEEE') + ')';
}
// entries = a dated line ("25Nov2026(Wednesday): ...") and the lines under it
function ritualEntries_(body) {
  const out = []; let cur = null;
  for (let i = 0; i < body.getNumChildren(); i++) {
    const el = body.getChild(i);
    const t = paraText_(el); if (t === null) continue;
    const m = t.match(R_DATE);
    if (m) {
      cur = { label: t.slice(0, m[0].length).replace(/:\s*$/, '').trim(), key: (m[1].length < 2 ? '0' : '') + m[1] + m[2].toLowerCase() + m[3],
              start: i, end: i, lines: [] };
      const rest = t.slice(m[0].length).trim(); if (rest) cur.lines.push(rest);
      out.push(cur);
    } else if (cur && t.trim()) { cur.end = i; cur.lines.push(t); }
  }
  return out;
}
function paraEl_(el) {
  const T = DocumentApp.ElementType;
  return el.getType() === T.PARAGRAPH ? el.asParagraph() : el.getType() === T.LIST_ITEM ? el.asListItem() : null;
}
function paraText_(el) { const p = paraEl_(el); return p ? p.getText() : null; }
function readRitual_(n) {
  const r = ritualBody_(), e = ritualEntries_(r.body);
  const keyOf = x => { const d = new Date(x.key.replace(/^(\d\d)([a-z]{3})(\d{4})$/, '$1 $2 $3')); return isNaN(d) ? 0 : d.getTime(); };
  const list = e.slice().sort((a, b) => keyOf(b) - keyOf(a)).slice(0, n)
    .map(x => ({ label: x.label, text: x.lines.join('\n'), words: x.lines.join(' ').split(/\s+/).filter(Boolean).length }));
  return { tab: r.title, url: r.doc.getUrl(), today: ritualLabel_(new Date()), entries: list };
}
function writeRitual_(b) {
  const text = String(b.text || '').replace(/\r/g, '').trim().slice(0, 20000);
  if (!text) return { ok: false, error: 'nothing to save' };
  const r = ritualBody_(), body = r.body, now = new Date(), label = ritualLabel_(now);
  const key = Utilities.formatDate(now, 'Asia/Kolkata', 'ddMMMyyyy').toLowerCase();
  const entries = ritualEntries_(body), today = entries.filter(x => x.key === key)[0];
  const ref = entries.length ? paraEl_(body.getChild(entries[0].start)).editAsText() : null;
  const font = (ref && ref.getFontFamily(0)) || 'Calibri', size = (ref && ref.getFontSize(0)) || 15;
  const ins = (i, t) => i >= body.getNumChildren() ? body.appendParagraph(t) : body.insertParagraph(i, t);
  const style = p => { p.setHeading(DocumentApp.ParagraphHeading.NORMAL);
    p.editAsText().setFontFamily(font).setFontSize(size).setBold(false); return p; };
  const lines = text.split('\n').map(x => x.trim()).filter(Boolean);
  let at;
  if (today) at = today.end + 1;                                          // add to today's entry
  else {
    at = RITUAL_NEWEST_FIRST && entries.length ? Math.min.apply(null, entries.map(x => x.start)) : body.getNumChildren();
    const h = style(ins(at, label + ':'));
    h.editAsText().setBold(0, label.length - 1, true); at++;
  }
  lines.forEach(l => { style(ins(at++, l)); });
  if (!today && at < body.getNumChildren()) style(ins(at, ''));   // blank line between days
  r.doc.saveAndClose();
  const words = (today ? today.lines.join(' ') + ' ' : '') + text;
  const n = words.split(/\s+/).filter(Boolean).length;
  if (n >= 200) { try { tickHabit_(Utilities.formatDate(now, 'Asia/Kolkata', 'yyyy-MM-dd'), 0); } catch (e) {} }
  return { ok: true, words: n, ticked: n >= 200 };
}
// sets one habit mark (0 = W) to ✓ for a day, leaving the others as they are
function tickHabit_(date, k) {
  const sh = habitSheet_(), last = sh.getLastRow();
  let row = 0;
  if (last >= 2) { const d = sh.getRange(2, 1, last - 1, 1).getDisplayValues();
    for (let i = 0; i < d.length; i++) if (d[i][0] === date) { row = i + 2; break; } }
  if (!row) { row = Math.max(2, last + 1); const [y, m, dd] = date.split('-').map(Number); sh.getRange(row, 1).setValue(new Date(y, m - 1, dd)); }
  sh.getRange(row, 2 + k).setValue('✓');
}
// run once after pasting the doc link: asks for Google Docs permission and checks the tab is found
function testRitual() { Logger.log(JSON.stringify(readRitual_(3)).slice(0, 3000)); }

/* ---------------- projects & small tasks (with progress bars) ---------------- */
const PROJ_TAB = 'Projects', PLOG_TAB = 'Project_Log';
const P_HEAD = ['Project / task', 'Type', 'Status', 'Progress %', 'Progress', 'Status on', 'Due date', 'Related files', 'Notes', 'Last update', 'Priority'];
const P_PRIO = ['Do First', 'Schedule', 'Delegate', "Don't Do"];   // Eisenhower: urgent+important / important / urgent / neither
const P_STATUS = ['Not started', 'In progress', 'On hold', 'Completed', 'Failed-Rejected'];
const P_TYPES = ['Project', 'Small task'];
function projectSheet_() {
  const ss = ss_();
  let sh = ss.getSheetByName(PROJ_TAB);
  if (sh) {
    if (!String(sh.getRange(1, 11).getValue()).trim()) {   // older sheet: add the Priority column (K)
      sh.getRange(1, 11).setValue('Priority').setFontWeight('bold').setBackground('#e8eefc');
      sh.getRange('K2:K1000').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(P_PRIO, true).setAllowInvalid(true).build());
    }
    return sh;
  }
  sh = ss.insertSheet(PROJ_TAB);
  sh.getRange(1, 1, 1, P_HEAD.length).setValues([P_HEAD]).setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1);
  sh.getRange('E1').setFormula('={"Progress";ARRAYFORMULA(IF(A2:A="",,IF(D2:D="","",REPT("█",ROUND(D2:D/10))&REPT("░",10-ROUND(D2:D/10))&"  "&D2:D&"%")))}');
  sh.getRange('B2:B1000').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(P_TYPES, true).build());
  sh.getRange('C2:C1000').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(P_STATUS, true).build());
  sh.getRange('D2:D1000').setDataValidation(SpreadsheetApp.newDataValidation().requireNumberBetween(0, 100).setAllowInvalid(false).build());
  sh.getRange('K2:K1000').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(P_PRIO, true).setAllowInvalid(true).build());
  sh.getRange('F2:G1000').setNumberFormat('dd mmm yyyy');
  sh.getRange('E2:E1000').setFontFamily('Roboto Mono');
  const col = (rg, f, bg, fc) => SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied(f).setBackground(bg).setFontColor(fc).setRanges([sh.getRange(rg)]).build();
  sh.setConditionalFormatRules([
    col('C2:C1000', '=$C2="Completed"', '#1e6b3a', '#ffffff'), col('C2:C1000', '=$C2="In progress"', '#d4f5c9', '#1e6b3a'),
    col('C2:C1000', '=$C2="Failed-Rejected"', '#b3261e', '#ffffff'), col('C2:C1000', '=$C2="On hold"', '#fff1c2', '#7a5b00'),
    col('C2:C1000', '=$C2="Not started"', '#eceff1', '#455a64'),
    col('E2:E1000', '=$C2="Completed"', '#ffffff', '#2e7d32'), col('E2:E1000', '=$C2="Failed-Rejected"', '#ffffff', '#c62828'),
    col('E2:E1000', '=$D2<>""', '#ffffff', '#e69500'),
    col('G2:G1000', '=AND($G2<>"",$G2<TODAY(),$C2<>"Completed",$C2<>"Failed-Rejected")', '#fde2e1', '#b3261e')]);
  sh.setColumnWidth(1, 260); sh.setColumnWidth(5, 170); sh.setColumnWidth(8, 180); sh.setColumnWidth(9, 260);
  // summary block
  sh.getRange('L1:M1').setValues([['Summary', '']]).setFontWeight('bold').setBackground('#e8eefc');
  const sum = [['Total', '=COUNTA(A2:A)']].concat(P_STATUS.map(st => [st, '=COUNTIF(C2:C,"' + st + '")']),
    [['Average progress (in progress)', '=IFERROR(ROUND(AVERAGEIFS(D2:D,C2:C,"In progress"),0)&"%","–")'],
     ['Overdue', '=COUNTIFS(G2:G,"<"&TODAY(),C2:C,"<>Completed",C2:C,"<>Failed-Rejected")'],
     ['Updated in last 7 days', '=COUNTIF(J2:J,">="&TODAY()-7)']]);
  sum.forEach((r, i) => { sh.getRange(2 + i, 12).setValue(r[0]); sh.getRange(2 + i, 13).setFormula(r[1]); });
  sh.setColumnWidth(12, 210);
  // starter rows from your old tracker (add links in "Related files" yourself)
  const d = (y, m, dd) => new Date(y, m - 1, dd);
  const seed = [
    ['Daily Diabetes/Money care/Reversal', 'Project', 'In progress', '', '', d(2025, 6, 27), '', 'Food for Diabetes', 'Finance_BKM'],
    ['Addiction Control', 'Project', 'In progress', '', '', d(2025, 12, 1), '', '', ''],
    ['2-D Material Simu', 'Project', 'In progress', '', '', '', '', '', 'Codes are ready'],
    ['Job Security: Neutron data analysis: Real time', 'Project', 'Completed', 100, '', d(2025, 6, 1), '', 'Update PPT file', 'Task Updates'],
    ['My Strength my CV & Interview Preparation', 'Project', 'Completed', 100, '', d(2025, 3, 25), '', 'Personal_…', ''],
    ['Writing Code Labview for CRP', 'Project', 'Completed', 100, '', d(2025, 2, 5), '', '', 'SHNO_11_07_2023_Onwards.pptx'],
    ['CRP final report', 'Project', 'Completed', 100, '', '', '', '', 'Done All'],
    ['Perovskite Dev NITP', 'Project', 'Completed', 100, '', d(2024, 11, 8), '', 'Dev Kumar…', 'Done all.'],
    ['Travel Plans', 'Project', 'Completed', 100, '', '', '', 'Travel Plans', 'Bali trip done'],
    ['2-D Materials for THz-X', 'Project', 'Failed-Rejected', '', '', d(2024, 10, 29), '', '', 'Sent to Piyush.'],
    ['STFMR device Fabrication - X', 'Project', 'Failed-Rejected', '', '', d(2024, 10, 29), '', 'For men m…', '']];
  seed.forEach(r => sh.appendRow(r.concat(['']).map((x, j) => j === 4 ? '' : x)));
  sh.getRange(2, 5, seed.length, 1).clearContent();
  return sh;
}
function plogSheet_() {
  const ss = ss_();
  let sh = ss.getSheetByName(PLOG_TAB);
  if (sh) return sh;
  sh = ss.insertSheet(PLOG_TAB);
  sh.getRange(1, 1, 1, 6).setValues([['Date', 'Time', 'Project / task', 'Status', 'Progress %', 'Update']]).setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1); sh.setColumnWidth(3, 260); sh.setColumnWidth(6, 360);
  sh.getRange('A2:A5000').setNumberFormat('yyyy-mm-dd');
  return sh;
}
function readProjects_() {
  const sh = projectSheet_(), last = sh.getLastRow();
  if (last < 2) return [];
  const rg = sh.getRange(2, 1, last - 1, P_HEAD.length), v = rg.getDisplayValues(), rt = rg.getRichTextValues(), raw = rg.getValues();
  const link = c => { try { const u = c.getLinkUrl() || (c.getRuns().map(x => x.getLinkUrl()).filter(Boolean)[0]); return u || ''; } catch (e) { return ''; } };
  const out = [];
  v.forEach((r, i) => { if (!String(r[0]).trim()) return;
    out.push({ row: i + 2, name: r[0], type: r[1] || 'Project', status: r[2], progress: r[3], on: r[5], due: r[6],
      dueIso: raw[i][6] instanceof Date ? Utilities.formatDate(raw[i][6], 'Asia/Kolkata', 'yyyy-MM-dd') : '', files: r[7], filesUrl: link(rt[i][7]), notes: r[8], notesUrl: link(rt[i][8]), updated: r[9], priority: P_PRIO.indexOf(r[10]) >= 0 ? r[10] : '' }); });
  return out;
}
// one daily update (from the web page): sets status / progress / note and writes a line in Project_Log
function updateProject_(b) {
  const sh = projectSheet_(), tz = 'Asia/Kolkata', now = new Date();
  const name = String(b.name || '').trim().slice(0, 120);
  if (!name) return { ok: false, error: 'project name is required' };
  const status = P_STATUS.indexOf(b.status) >= 0 ? b.status : 'In progress';
  let prog = b.progress === '' || b.progress == null ? '' : Math.max(0, Math.min(100, Math.round(Number(b.progress))));
  if (status === 'Completed') prog = 100;
  const prio = P_PRIO.indexOf(b.priority) >= 0 ? b.priority : '';
  const note = String(b.note || '').slice(0, 500), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const stamp = Utilities.formatDate(now, tz, 'yyyy-MM-dd HH:mm');
  let row = Number(b.row) || 0;
  if (row > 1 && String(sh.getRange(row, 1).getValue()).trim() !== name) row = 0;   // sheet changed: find by name
  if (!row) { const names = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
    for (let i = 1; i < names.length; i++) if (String(names[i][0]).trim().toLowerCase() === name.toLowerCase()) { row = i + 1; break; } }
  if (!row) {
    if (!prio) return { ok: false, error: 'choose a priority (Do First / Schedule / Delegate / Don\'t Do)' };
    sh.appendRow([name, P_TYPES.indexOf(b.type) >= 0 ? b.type : 'Project', status, prog, '', today, b.due ? new Date(b.due + 'T00:00:00') : '', '', note, stamp, prio]);
    row = sh.getLastRow(); sh.getRange(row, 5).clearContent();
  } else {
    sh.getRange(row, 3, 1, 2).setValues([[status, prog]]);
    sh.getRange(row, 6).setValue(today);
    if (b.due) sh.getRange(row, 7).setValue(new Date(b.due + 'T00:00:00'));
    if (P_TYPES.indexOf(b.type) >= 0) sh.getRange(row, 2).setValue(b.type);
    if (note) sh.getRange(row, 9).setValue(note);
    sh.getRange(row, 10).setValue(stamp);
    if (prio) sh.getRange(row, 11).setValue(prio);
  }
  plogSheet_().appendRow([today, Utilities.formatDate(now, tz, 'HH:mm'), name, status, prog, note]);
  return { ok: true, row: row };
}
// priority only (used by the "sort them one by one" prompt on the page)
function setProjectPrio_(b) {
  const sh = projectSheet_(), row = Number(b.row) || 0;
  if (P_PRIO.indexOf(b.priority) < 0) return { ok: false, error: 'bad priority' };
  if (row < 2 || String(sh.getRange(row, 1).getValue()).trim() !== String(b.name || '').trim()) return { ok: false, error: 'project not found: reload the page' };
  sh.getRange(row, 11).setValue(b.priority);
  return { ok: true };
}
/* ---------------- SWOT decision maker (tab SWOT_Decisions) ----------------
 * kind S/W/O/T = a point (logic + points 1-10); C = conclusion (points = net score at that moment). */
const SWD_TAB = 'SWOT_Decisions', SWD_HEAD = ['id', 'topic', 'kind', 'logic', 'date', 'points'];
function swdSheet_() {
  const ss = ss_(); let sh = ss.getSheetByName(SWD_TAB);
  if (sh) return sh;
  sh = ss.insertSheet(SWD_TAB);
  sh.getRange(1, 1, 1, SWD_HEAD.length).setValues([SWD_HEAD]).setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1); sh.setColumnWidth(4, 520); sh.getRange('D2:D5000').setWrap(true);
  return sh;
}
function readSwot_() {
  const sh = swdSheet_(), last = sh.getLastRow(); if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, SWD_HEAD.length).getValues().map(r => ({ id: String(r[0]), topic: String(r[1]), kind: String(r[2]), text: String(r[3]),
    date: r[4] instanceof Date ? Utilities.formatDate(r[4], 'Asia/Kolkata', 'yyyy-MM-dd') : String(r[4]), points: r[5] === '' ? '' : Number(r[5]) })).filter(r => r.id);
}
function swdAdd_(b) {
  const topic = String(b.topic || '').trim().slice(0, 100), kind = String(b.kind || ''), text = String(b.text || '').trim().slice(0, 1500);
  if (!topic) return { ok: false, error: 'give the analysis a topic' };
  if (['S', 'W', 'O', 'T', 'C'].indexOf(kind) < 0) return { ok: false, error: 'bad kind' };
  if (!text) return { ok: false, error: 'write the point' };
  const pts = b.points === '' || b.points == null ? '' : Math.max(-1000, Math.min(1000, Math.round(Number(b.points)) || 0));
  if (kind !== 'C' && pts === '') return { ok: false, error: 'give the point a score' };
  swdSheet_().appendRow([Utilities.getUuid().slice(0, 8), topic, kind, text, new Date(), pts]);
  return { ok: true, swot: readSwot_() };
}
function swdScore_(b) {
  const sh = swdSheet_(), last = sh.getLastRow(), v = Math.max(1, Math.min(10, Math.round(Number(b.points)) || 1));
  if (last >= 2) { const ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(b.id)) { sh.getRange(i + 2, 6).setValue(v); break; } }
  return { ok: true, swot: readSwot_() };
}
function swdDel_(b) {
  const sh = swdSheet_(), last = sh.getLastRow();
  if (last >= 2) { const ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (let i = ids.length - 1; i >= 0; i--) if (String(ids[i][0]) === String(b.id)) { sh.deleteRow(i + 2); break; } }
  return { ok: true, swot: readSwot_() };
}

/* ---------------- Ikigai / SWOT thoughts ---------------- */
const THT_TAB = 'Ikigai_SWOT', THT_HEAD = ['Date', 'Time', 'Lens', 'Group', 'Thought'];
const THT_LENS = { 'Love': 'Ikigai', 'Good at': 'Ikigai', 'World needs': 'Ikigai', 'Paid for': 'Ikigai', 'Strength': 'SWOT', 'Weakness': 'SWOT', 'Opportunity': 'SWOT', 'Threat': 'SWOT', 'Decision / insight': 'Note' };
function thoughtSheet_() {
  const ss = ss_(); let sh = ss.getSheetByName(THT_TAB);
  if (sh) return sh;
  sh = ss.insertSheet(THT_TAB);
  sh.getRange(1, 1, 1, THT_HEAD.length).setValues([THT_HEAD]).setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1); sh.setColumnWidth(5, 600); sh.getRange('E2:E5000').setWrap(true);
  return sh;
}
function addThought_(b) {
  const lens = String(b.lens || ''), text = String(b.text || '').trim().slice(0, 2000);
  if (!THT_LENS[lens]) return { ok: false, error: 'choose a lens' };
  if (!text) return { ok: false, error: 'write your thought' };
  const now = new Date(), sh = thoughtSheet_();
  sh.appendRow([Utilities.formatDate(now, 'Asia/Kolkata', 'yyyy-MM-dd'), Utilities.formatDate(now, 'Asia/Kolkata', 'HH:mm'), lens, THT_LENS[lens], text]);
  return { ok: true };
}
function readThoughts_(n) {
  const sh = thoughtSheet_(), last = sh.getLastRow(); if (last < 2) return [];
  const from = Math.max(2, last - n + 1), v = sh.getRange(from, 1, last - from + 1, 5).getDisplayValues();
  return v.map((r, i) => ({ date: r[0], time: r[1], lens: r[2], group: r[3], text: r[4] })).reverse();
}
// edits typed straight into the Projects tab: stamp the date, 100% on Completed, and log it
function onProjectEdit(e) {
  try {
    const sh = e.range.getSheet(); if (sh.getName() !== PROJ_TAB) return;
    const r = e.range.getRow(), c = e.range.getColumn(); if (r < 2 || (c !== 3 && c !== 4) || e.range.getNumRows() > 1) return;
    const name = String(sh.getRange(r, 1).getValue()).trim(); if (!name) return;
    const now = new Date(), status = String(sh.getRange(r, 3).getValue());
    if (status === 'Completed') sh.getRange(r, 4).setValue(100);
    sh.getRange(r, 6).setValue(new Date(now.getFullYear(), now.getMonth(), now.getDate()));
    sh.getRange(r, 10).setValue(Utilities.formatDate(now, 'Asia/Kolkata', 'yyyy-MM-dd HH:mm'));
    plogSheet_().appendRow([new Date(now.getFullYear(), now.getMonth(), now.getDate()), Utilities.formatDate(now, 'Asia/Kolkata', 'HH:mm'),
      name, status, sh.getRange(r, 4).getValue(), '(edited in sheet)']);
  } catch (err) { console.warn(err); }
}
// run once: creates the Projects + Project_Log tabs and the edit trigger
function setupProjects() {
  projectSheet_(); plogSheet_();
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'onProjectEdit').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('onProjectEdit').forSpreadsheet(SHEET_ID).onEdit().create();
  Logger.log('Projects tab ready');
}

/* ------- automatic Correct / Wrong at 3:45 PM for plain stock / index entries ------- */
function autoResult() {
  const tz = 'Asia/Kolkata', now = new Date(), day = Utilities.formatDate(now, tz, 'u');
  if (day === '6' || day === '7') return;                          // Saturday / Sunday
  const today = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  const sh = journalSheet_(), last = sh.getLastRow(); if (last < 2) return;
  const v = sh.getRange(2, 1, last - 1, J_HEAD.length).getDisplayValues();
  const px = ss_().getSheetByName('_px') || ss_().insertSheet('_px'); px.hideSheet();
  v.forEach((r, i) => {
    const [id, date, , inst, dir, entry] = r, res = r[10];
    if (date !== today || (res && res !== 'Open') || !inst || /\s/.test(inst.trim())) return;
    const e = parseFloat(String(entry).replace(/[^\d.]/g, '')); if (!(e > 0)) return;
    const up = /buy|long|bull/i.test(dir), down = /sell|short|bear/i.test(dir); if (!up && !down) return;
    const sym = inst.indexOf(':') > 0 ? inst : ({ NIFTY: 'INDEXNSE:NIFTY_50', BANKNIFTY: 'INDEXNSE:NIFTY_BANK', SENSEX: 'INDEXBOM:SENSEX' }[inst] || 'NSE:' + inst);
    px.getRange('A1').setFormula('=GOOGLEFINANCE("' + sym + '","price")'); SpreadsheetApp.flush(); Utilities.sleep(1500);
    const c = Number(px.getRange('A1').getValue()); if (!(c > 0)) return;
    const ok = up ? c > e : c < e;
    sh.getRange(i + 2, 11, 1, 4).setValues([[ok ? 'Correct (auto)' : 'Wrong (auto)', c,
      'close ' + c + ' vs entry ' + e, Utilities.formatDate(now, tz, 'yyyy-MM-dd HH:mm')]]);
  });
}
function installAutoResult() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'autoResult').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('autoResult').timeBased().everyDays(1).atHour(15).nearMinute(45).inTimezone('Asia/Kolkata').create();
  Logger.log('autoResult will run every weekday around 3:45 PM IST');
}

/* ---------------- NSE data relay (only nseindia.com addresses) ---------------- */
function nseFetch_(path) {
  if (!/^\/(api\/[\w\-]+(\?[\w=&%.\-]*)?|content\/nsccl\/fao_participant_oi_\d{8}\.csv)$/.test(path)) return { ok: false, error: 'path not allowed' };
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
  const host = path.indexOf('/content/') === 0 ? 'https://nsearchives.nseindia.com' : 'https://www.nseindia.com';
  let cookie = '';
  if (host.indexOf('www.') > 0) {                 // NSE wants the cookies its own web page sets
    const home = UrlFetchApp.fetch('https://www.nseindia.com/option-chain', { headers: { 'User-Agent': ua, 'Accept': 'text/html' }, muteHttpExceptions: true, followRedirects: true });
    let sc = home.getAllHeaders()['Set-Cookie'] || [];
    if (!Array.isArray(sc)) sc = [sc];
    cookie = sc.map(c => String(c).split(';')[0]).join('; ');
  }
  const r = UrlFetchApp.fetch(host + path, { headers: { 'User-Agent': ua, 'Accept': 'application/json, text/plain, */*',
    'Referer': 'https://www.nseindia.com/option-chain', 'Cookie': cookie }, muteHttpExceptions: true, followRedirects: true });
  return { ok: r.getResponseCode() === 200, status: r.getResponseCode(), body: r.getContentText().slice(0, 2500000) };
}

/* ---------------- one-time helpers ---------------- */
function setToken() {
  let t = props_().getProperty('BRIEF_TOKEN');
  if (!t) { t = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); props_().setProperty('BRIEF_TOKEN', t); }
  journalKey_(); journalSheet_(); habitSheet_(); sugarSheet_(); readTasks_(); readEmails_(); readWatch_();   // permission prompts + creates the journal tab
  Logger.log('GAS_TOKEN = ' + t);
}
function testOutput() {
  Logger.log(JSON.stringify({ watch: readWatch_(), journal: readJournal_(5), tasks: readTasks_() }).slice(0, 4000));
}
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------------- grammar lessons (Grammar_Lessons tab) ----------------
   One row per lesson. The page writes the dates when you press "Learnt" / "Revised";
   you can also type a date in columns E-G yourself. Column H shows the next revision date. */
const G_HEAD = ['No', 'Topic', 'Book area', 'Date given', 'Learnt on', '7-day revision on', '30-day revision on',
                'Next due', 'Lesson (JSON, please do not edit)'];
function grammarSheet_() {
  const ss = ss_();
  let sh = ss.getSheetByName(GRAMMAR_TAB);
  if (sh) return sh;
  sh = ss.insertSheet(GRAMMAR_TAB);
  sh.getRange(1, 1, 1, G_HEAD.length).setValues([G_HEAD]).setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1); sh.setColumnWidth(2, 320); sh.setColumnWidth(3, 220); sh.setColumnWidth(9, 120);
  sh.getRange('D2:H2000').setNumberFormat('yyyy-mm-dd');
  return sh;
}
function gDate_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Kolkata', 'yyyy-MM-dd');
  return String(v || '').trim();
}
function gRowOf_(sh, no) {
  const last = sh.getLastRow();
  if (last < 2) return 0;
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (Number(ids[i][0]) === Number(no)) return i + 2;
  return 0;
}
function gNextDueFormula_(r) {
  return '=IF(E' + r + '="","learn first",IF(F' + r + '="",E' + r + '+7,IF(G' + r + '="",E' + r + '+30,"all revised ✓")))';
}
function readGrammar_(withLesson) {
  const sh = grammarSheet_(), last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 9).getValues().filter(r => r[0] !== '').map(r => {
    const o = { no: Number(r[0]), topic: String(r[1]), area: String(r[2]), given: gDate_(r[3]),
                learnt: gDate_(r[4]), rev7: gDate_(r[5]), rev30: gDate_(r[6]) };
    if (withLesson) { try { o.lesson = JSON.parse(r[8]); } catch (err) { o.lesson = null; } }
    return o;
  });
}
function gUpsert_(sh, no, topic, area, lesson) {
  let r = gRowOf_(sh, no);
  const today = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
  if (!r) {
    r = sh.getLastRow() + 1;
    sh.getRange(r, 1, 1, 4).setValues([[no, topic, area, today]]);
    sh.getRange(r, 8).setFormula(gNextDueFormula_(r));
  } else if (topic) {
    sh.getRange(r, 2, 1, 2).setValues([[topic, area || sh.getRange(r, 3).getValue()]]);
  }
  if (lesson) sh.getRange(r, 9).setValue(String(lesson).slice(0, 49000));
  return r;
}
function addGrammar_(b) {             // morning run: a new lesson
  const sh = grammarSheet_();
  const r = gUpsert_(sh, Number(b.no), String(b.topic || ''), String(b.area || ''), b.lesson || '');
  return { ok: true, row: r };
}
function markGrammar_(b) {            // page: Learnt / 7-day revised / 30-day revised (undo = clear)
  const col = { learnt: 5, rev7: 6, rev30: 7 }[b.kind];
  if (!col || !b.no) return { ok: false, error: 'bad grammar mark' };
  const sh = grammarSheet_();
  const r = gUpsert_(sh, Number(b.no), String(b.topic || ''), String(b.area || ''), b.lesson || '');
  sh.getRange(r, col).setValue(b.undo ? '' : Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd'));
  return { ok: true, grammar: readGrammar_(false) };
}

/* ---------------- charisma lessons marked done (Charisma_Log tab) ---------------- */
function charmSheet_() {
  const ss = ss_();
  let sh = ss.getSheetByName(CHARM_TAB);
  if (sh) return sh;
  sh = ss.insertSheet(CHARM_TAB);
  sh.getRange(1, 1, 1, 4).setValues([['Marked done on', 'Lesson date', 'Technique', 'Story']])
    .setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1); sh.getRange('B2:B2000').setNumberFormat('@'); sh.setColumnWidth(3, 260); sh.setColumnWidth(4, 320);
  return sh;
}
function readCharmDone_() {
  const sh = charmSheet_(), last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 2, last - 1, 1).getValues().map(r => gDate_(r[0])).filter(String);
}
function charmDone_(b) {
  const sh = charmSheet_(), date = String(b.date || '');
  if (!date) return { ok: false, error: 'no lesson date' };
  const last = sh.getLastRow();
  if (last >= 2) {                     // remove an earlier mark for the same lesson (also used for undo)
    const v = sh.getRange(2, 2, last - 1, 1).getValues();
    for (let i = v.length - 1; i >= 0; i--) if (gDate_(v[i][0]) === date) sh.deleteRow(i + 2);
  }
  if (!b.undo) {
    sh.insertRowAfter(1);
    sh.getRange(2, 2).setNumberFormat('@');
    sh.getRange(2, 1, 1, 4).setValues([[Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm'), date,
      String(b.topic || ''), String(b.story || '')]]);
  }
  return { ok: true, charmDone: readCharmDone_() };
}



/* ---------------- WBCS GK: current affairs read-log, light page state, weekly review ----------------
   Current_Affairs tab: one row per item you mark as read (date read, batch, category, headline, fact, source, id).
   State (mnemonic queue, Next Chapter ticks) lives in Script Properties, not in a sheet: small JSON, no clutter. */
const CA_TAB = 'Current_Affairs', WK_TAB = 'Weekly_Review';
const CA_HEAD = ['Date read', 'Batch', 'Category', 'Event date', 'Headline', 'Fact', 'Source', 'Id'];
function today_() { return Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd'); }
function caSheet_() {
  const ss = ss_(); let sh = ss.getSheetByName(CA_TAB);
  if (sh) return sh;
  sh = ss.insertSheet(CA_TAB);
  sh.getRange(1, 1, 1, CA_HEAD.length).setValues([CA_HEAD]).setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1); sh.setColumnWidth(5, 320); sh.setColumnWidth(6, 520); sh.setColumnWidth(7, 220);
  sh.getRange('A2:A5000').setNumberFormat('@');
  return sh;
}
function readCaIds_() {
  const sh = caSheet_(), last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 8, last - 1, 1).getValues().map(r => String(r[0])).filter(Boolean);
}
function caRead_(b) {                    // b.items = [{id,batch,cat,date,headline,fact,src}]
  const sh = caSheet_(), have = {};
  readCaIds_().forEach(i => have[i] = 1);
  const rows = [], d = today_();
  (b.items || []).forEach(it => {
    if (!it || !it.id || have[it.id]) return;
    rows.push([d, it.batch || '', it.cat || '', it.date || '', it.headline || '', it.fact || '', it.src || '', String(it.id)]);
  });
  if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, CA_HEAD.length).setValues(rows);
  return { ok: true, saved: rows.length, date: d };
}
function readState_() {
  try { return JSON.parse(props_().getProperty('GK_STATE') || '{}'); } catch (e) { return {}; }
}
function saveState_(b) {                 // merges top-level keys: {action:'state', patch:{mn:{...}, nc:{...}}}
  const cur = readState_(), patch = b.patch || {};
  Object.keys(patch).forEach(k => cur[k] = patch[k]);
  const str = JSON.stringify(cur);
  if (str.length > 8000) return { ok: false, error: 'state too large' };
  props_().setProperty('GK_STATE', str);
  return { ok: true };
}
/* ---------------- Practice tracker (one JSON cell in the Practice_Data tab) ---------------- */
function practiceSheet_() {
  const ss = ss_(); let sh = ss.getSheetByName('Practice_Data');
  if (sh) return sh;
  sh = ss.insertSheet('Practice_Data');
  sh.getRange('A1').setNumberFormat('@');
  sh.getRange('B1').setValue('Do not edit A1: it holds the Practice page data as JSON. Saved by the Morning Brief page.');
  return sh;
}
function readPractice_() {
  const v = practiceSheet_().getRange('A1').getValue();
  if (!v) return null;
  try { return JSON.parse(String(v)); } catch (e) { return null; }
}
function savePractice_(b) {
  const d = b.data;
  if (!d || !Array.isArray(d.s) || !Array.isArray(d.g) || typeof d.r !== 'object') return { ok: false, error: 'bad data' };
  const str = JSON.stringify(d);
  if (str.length > 45000) return { ok: false, error: 'too large: download a backup and restore a trimmed copy' };
  const lock = LockService.getScriptLock(); lock.waitLock(15000);
  try { practiceSheet_().getRange('A1').setValue(str); } finally { lock.releaseLock(); }
  return { ok: true };
}

function vocabSheet_() {
  const ss = ss_(); let sh = ss.getSheetByName('Vocab_Data');
  if (sh) return sh;
  sh = ss.insertSheet('Vocab_Data');
  sh.getRange('A1').setNumberFormat('@');
  sh.getRange('B1').setValue('Do not edit A1: it holds the ids of vocabulary words marked read, as JSON.');
  return sh;
}
function readVocab_() {
  const v = vocabSheet_().getRange('A1').getValue();
  if (!v) return null;
  try { return JSON.parse(String(v)); } catch (e) { return null; }
}
function saveVocab_(b) {
  const d = b.data;
  if (!d || !Array.isArray(d.read)) return { ok: false, error: 'bad data' };
  const ids = d.read.map(Number).filter(n => n >= 1 && n <= 1000);
  const lock = LockService.getScriptLock(); lock.waitLock(15000);
  try { vocabSheet_().getRange('A1').setValue(JSON.stringify({ upd: Number(d.upd) || Date.now(), read: ids })); } finally { lock.releaseLock(); }
  return { ok: true };
}

function kcSheet_() {
  const ss = ss_(); let sh = ss.getSheetByName('KeyCoding_Data');
  if (sh) return sh;
  sh = ss.insertSheet('KeyCoding_Data');
  sh.getRange('A1').setNumberFormat('@');
  sh.getRange('B1').setValue('Do not edit A1: it holds the KeyCoding progress as JSON.');
  return sh;
}
function readKc_() {
  const v = kcSheet_().getRange('A1').getValue();
  if (!v) return null;
  try { return JSON.parse(String(v)); } catch (e) { return null; }
}
function saveKc_(b) {
  const d = b.data;
  if (!d || typeof d.log !== 'object' || !d.start) return { ok: false, error: 'bad data' };
  const str = JSON.stringify({ v: 1, upd: Number(d.upd) || Date.now(), start: String(d.start), log: d.log });
  if (str.length > 45000) return { ok: false, error: 'too large' };
  const lock = LockService.getScriptLock(); lock.waitLock(15000);
  try { kcSheet_().getRange('A1').setValue(str); } finally { lock.releaseLock(); }
  return { ok: true };
}

const WK_HEAD = ['Week ending (Sun)', 'Day of 90', 'Went well', 'Stuck / avoided', 'Next week: one focus', 'Saved at'];
function weeklySheet_() {
  const ss = ss_(); let sh = ss.getSheetByName(WK_TAB);
  if (sh) return sh;
  sh = ss.insertSheet(WK_TAB);
  sh.getRange(1, 1, 1, WK_HEAD.length).setValues([WK_HEAD]).setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1); sh.getRange('A2:A500').setNumberFormat('@');
  [3, 4, 5].forEach(c => sh.setColumnWidth(c, 320));
  return sh;
}
function readWeekly_(n) {
  const sh = weeklySheet_(), last = sh.getLastRow();
  if (last < 2) return [];
  const from = Math.max(2, last - n + 1);
  return sh.getRange(from, 1, last - from + 1, WK_HEAD.length).getValues()
    .map(r => ({ week: String(r[0]), day: r[1], well: r[2], stuck: r[3], focus: r[4] }));
}
function saveWeekly_(b) {                // one row per week: overwrite if same week
  const sh = weeklySheet_(), last = sh.getLastRow(), wk = String(b.week || today_());
  const row = [wk, b.day || '', b.well || '', b.stuck || '', b.focus || '', Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm')];
  let r = 0;
  if (last >= 2) { const w = sh.getRange(2, 1, last - 1, 1).getValues(); for (let i = 0; i < w.length; i++) if (String(w[i][0]) === wk) { r = i + 2; break; } }
  sh.getRange(r || last + 1, 1, 1, WK_HEAD.length).setValues([row]);
  return { ok: true };
}

function mnemSheet_() {
  const ss = ss_(); let sh = ss.getSheetByName('Mnemonics_Data');
  if (sh) return sh;
  sh = ss.insertSheet('Mnemonics_Data');
  sh.getRange('A1').setNumberFormat('@');
  sh.getRange('B1').setValue('Do not edit A1: it holds the ids of SI exam mnemonics marked read, as JSON.');
  return sh;
}
function readMnem_() {
  const v = mnemSheet_().getRange('A1').getValue();
  if (!v) return null;
  try { return JSON.parse(String(v)); } catch (e) { return null; }
}
function saveMnem_(b) {
  const d = b.data;
  if (!d || !Array.isArray(d.read)) return { ok: false, error: 'bad data' };
  const ids = d.read.map(Number).filter(n => n >= 1 && n <= 500);
  const lock = LockService.getScriptLock(); lock.waitLock(15000);
  try { mnemSheet_().getRange('A1').setValue(JSON.stringify({ upd: Number(d.upd) || Date.now(), read: ids })); } finally { lock.releaseLock(); }
  return { ok: true };
}
