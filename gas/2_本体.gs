/**
 * セキュリティニュース 収集・要約・配信（Google Apps Script）
 *
 * 使い方はリポジトリの「手順.md」を見てください。
 * 秘密の値（Gemini の API キー・合言葉）はスクリプトプロパティにだけ置き、コードには書きません。
 */

var CONFIG = {
  SHEET_ARTICLES: '記事',
  SHEET_SOURCES: '情報源の状態',
  SHEET_LOG: 'ログ',
  SHEET_SETUP: 'iPhone設定',
  APP_PAGE: 'https://tkg0614.github.io/security-news/',
  KEEP_DAYS: 14,            // シートに残す日数
  FIRST_DAYS: 3,            // 新しく見つけた記事のうち、これより古いものは入れない
  SNAPSHOT_DAYS: 7,         // アプリに渡す日数
  SNAPSHOT_MAX: 1500,       // アプリに渡す最大件数
  GEMINI_DAILY_LIMIT: 400,  // 太平洋時間の1日あたりで止める回数（無料枠の目安 500 回）
  BATCH_SIZE: 20,           // Flash-Lite に1回で渡す件数
  GEMMA_BATCH_SIZE: 8,      // Gemma に1回で渡す件数（1分1.6万トークンまで）
  BODY_CHARS: 3000,         // 要約に使う本文の文字数
  DESC_CHARS: 600,          // 保存する説明文の文字数
  REPOST_CHARS: 8000,       // 転載可の本文を保存する文字数
  RUN_LIMIT_MS: 150 * 1000,       // 1回の実行で新しい作業を始めてよい時間（GAS は6分で止まる）
  COLLECT_LIMIT_MS: 75 * 1000,    // そのうち情報源の取得・読み取りに使う時間
  FETCH_CHUNK: 20,                // 情報源を同時に取りに行く数
  HANG_REST_MS: 24 * 3600 * 1000, // 1か所だけで取りに行っても止まった情報源を休ませる時間
  SUSPECT_PER_RUN: 4,             // 止まったことがある情報源を1回で確かめる数
  MAX_URLS_PER_RUN: 80,           // 1回で取りに行く情報源の URL の上限（残りは次の回）
  FEED_MAX_ITEMS: 100,            // 1つのフィードから読む記事の上限
  XML_FALLBACK_MAX: 300000,       // 正規表現で読めないとき XML として読み直すのはこの文字数まで
  DAILY_RUNTIME_MS: 80 * 60 * 1000, // 1日の実行時間の目安（無料アカウントの上限は90分）
  SIMPLE_PER_RUN: 30        // Gemini が使えないときに簡易表示にする1回あたりの件数
};

var COLS = ['id', '取得', '公開', '情報源ID', 'URL', '見出し', '説明文', '本文', '状態', '見出し_日本語', '要約', '要点', '分類', '重要度', '話題キー', '障害の状態', 'CVE', '製品', 'モデル', '翻訳'];
var C = {}; COLS.forEach(function (n, i) { C[n] = i; });

// ==================================================================
// メニュー・初期設定
// ==================================================================

function onOpen() {
  SpreadsheetApp.getUi().createMenu('ニュースアプリ')
    .addItem('1. Gemini の API キーを登録', 'menuSetApiKey')
    .addItem('2. 初期設定（シート作成・30分ごとの実行）', 'menuSetup')
    .addItem('3. 合言葉を表示', 'menuShowKey')
    .addItem('4. iPhone 用の設定リンクを作る', 'makeIphoneLink')
    .addItem('iPhone 用の設定リンクを消す', 'clearIphoneLink')
    .addSeparator()
    .addItem('いますぐ集める', 'runCollect')
    .addItem('動作の確認（Gemini につながるか）', 'menuTestGemini')
    .addItem('合言葉を作り直す', 'menuResetKey')
    .addItem('30分ごとの実行を止める', 'menuStop')
    .addToUi();
}

function menuSetApiKey() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Gemini の API キー', 'Google AI Studio で作った API キーを貼り付けてください。', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var key = r.getResponseText().trim();
  if (!key) return;
  PropertiesService.getScriptProperties().setProperty('GEMINI_API_KEY', key);
  PropertiesService.getScriptProperties().deleteProperty('MODELS');
  PropertiesService.getScriptProperties().deleteProperty('GEMINI_OFF');
  ui.alert('登録しました。次に「2. 初期設定」を実行してください。');
}

function menuSetup() {
  setupSheets_();
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('APP_KEY')) props.setProperty('APP_KEY', makeKey_());
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'runCollect') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('runCollect').timeBased().everyMinutes(30).create();
  SpreadsheetApp.getUi().alert('初期設定が終わりました。30分ごとに記事を集めます。\n\n続けて「いますぐ集める」を1回実行してから、手順どおりウェブアプリとしてデプロイしてください。');
}

function menuShowKey() {
  var key = PropertiesService.getScriptProperties().getProperty('APP_KEY');
  SpreadsheetApp.getUi().alert(key ? 'アプリの設定画面に入れる合言葉:\n\n' + key : 'まだありません。「2. 初期設定」を実行してください。');
}

/** iPhone 用の設定リンクを「iPhone設定」シートに書く（合言葉が入るので、使い終わったら消す） */
function makeIphoneLink() {
  var key = PropertiesService.getScriptProperties().getProperty('APP_KEY');
  // エディタから動かすと getUrl() は /dev を返すので、公開した /exec の URL をプロパティに入れておく
  var url = PropertiesService.getScriptProperties().getProperty('WEBAPP_URL') || ScriptApp.getService().getUrl();
  if (url && url.slice(-4) === '/dev') throw new Error('つなぐ先が /dev になっています。デプロイしたウェブアプリの URL（/exec）をスクリプト プロパティ WEBAPP_URL に入れてください');
  if (!key || !url) throw new Error('合言葉かウェブアプリの URL がまだありません');
  var link = CONFIG.APP_PAGE + '#/setup?u=' + encodeURIComponent(url) + '&k=' + encodeURIComponent(key);
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(CONFIG.SHEET_SETUP) || ss.insertSheet(CONFIG.SHEET_SETUP);
  sh.clear();
  sh.getRange(1, 1).setValue('iPhone で下のリンクを開くと、アプリに URL と合言葉が入ります。');
  sh.getRange(2, 1).setFormula('=HYPERLINK("' + link + '","アプリを設定する")');
  sh.getRange(3, 1).setValue('ホーム画面のアプリで見本のままのときは、次の行を長押しでコピーし、アプリの「設定」の URL 欄に貼って「保存して読み込む」を押してください。');
  sh.getRange(4, 1).setValue(link);
  sh.getRange(5, 1).setValue('使い終わったら、メニューの「iPhone 用の設定リンクを消す」でこのシートを消してください。');
  console.log('iPhone 用の設定リンクを書きました。つなぐ先: ' + url);
}

function clearIphoneLink() {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(CONFIG.SHEET_SETUP);
  if (sh) ss.deleteSheet(sh);
}

function menuResetKey() {
  PropertiesService.getScriptProperties().setProperty('APP_KEY', makeKey_());
  menuShowKey();
}

function menuStop() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'runCollect') ScriptApp.deleteTrigger(t);
  });
  SpreadsheetApp.getUi().alert('30分ごとの実行を止めました。再開は「2. 初期設定」です。');
}

function menuTestGemini() {
  var msg;
  try {
    var m = pickModels_(true);
    var res = callGemini_(m.lite, [{ i: 0, src: 'テスト', title: 'Test: Microsoft fixes actively exploited Windows Server flaw', text: 'Microsoft released an update fixing CVE-2026-0000, which attackers are exploiting.' }], true);
    msg = '使えるモデル: ' + (m.lite || 'なし') + ' / 代わり: ' + (m.gemma || 'なし') + '\n\n試しの要約:\n' + JSON.stringify(res[0], null, 1);
  } catch (e) {
    msg = 'うまくいきませんでした: ' + e.message;
  }
  SpreadsheetApp.getUi().alert(msg);
}

function makeKey_() {
  var b = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  return b.slice(0, 24);
}

function setupSheets_() {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(CONFIG.SHEET_ARTICLES) || ss.insertSheet(CONFIG.SHEET_ARTICLES);
  if (sh.getLastRow() === 0) { sh.appendRow(COLS); sh.setFrozenRows(1); }
  var ss2 = ss.getSheetByName(CONFIG.SHEET_SOURCES) || ss.insertSheet(CONFIG.SHEET_SOURCES);
  if (ss2.getLastRow() === 0) { ss2.appendRow(['情報源ID', '名前', '最後に取れた時刻', '最後に試した時刻', '直近の結果', '取れた件数']); ss2.setFrozenRows(1); }
  var lg = ss.getSheetByName(CONFIG.SHEET_LOG) || ss.insertSheet(CONFIG.SHEET_LOG);
  if (lg.getLastRow() === 0) { lg.appendRow(['時刻', '内容']); lg.setFrozenRows(1); }
  return sh;
}

function log_(msg) {
  try {
    var lg = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET_LOG);
    if (!lg) return;
    lg.appendRow([new Date(), String(msg).slice(0, 2000)]);
    if (lg.getLastRow() > 600) lg.deleteRows(2, 200);
  } catch (e) { /* ログは失敗しても続ける */ }
}

// ==================================================================
// 30分ごとの本体
// ==================================================================

function runCollect() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  var started = Date.now();
  var t = { collect: 0, save: 0, summarize: 0 };
  var counted = 0;
  try {
    var budget = runBudget_();
    if (!budget) { lock.releaseLock(); return; }
    var sh = setupSheets_();
    var data = readArticles_(sh);
    console.log('読み込みおわり ' + data.rows.length + '行 ' + (Date.now() - started) + 'ms'); var info = collect_(data, started, budget);
    t.collect = Date.now() - started; console.log('収集おわり ' + Math.round(t.collect / 1000) + '秒 ' + data.rows.length + '行');
    // 要約の前にいったん保存する（途中で止まっても集めた記事は残る）
    cleanup_(data);
    writeArticles_(sh, data);
    t.save = Date.now() - started - t.collect; console.log('保存おわり ' + Math.round(t.save / 1000) + '秒');
    var summarized = summarize_(data, started, budget);
    t.summarize = Date.now() - started - t.collect - t.save;
    cleanup_(data);
    writeArticles_(sh, data);
    var snap = buildSnapshot_(data);
    saveSnapshot_(snap);
    counted = Date.now();
    addRuntime_(counted - started);
    log_('追加 ' + info.added + ' 件 / 要約 ' + summarized + ' 件 / 取得 ' + info.done + '/' + info.due + ' か所' +
      (info.left ? '（残り ' + info.left + ' か所は次回）' : '') + ' / ' + Math.round((Date.now() - started) / 1000) + ' 秒' +
      '（取得 ' + Math.round(t.collect / 1000) + '・保存 ' + Math.round(t.save / 1000) + '・要約 ' + Math.round(t.summarize / 1000) + '）' +
      (info.slow.length ? ' / 遅い: ' + info.slow.join(', ') : ''));
    // 止まったことがある情報源は、全部保存したあとで1か所ずつ確かめる
    var chk = checkSuspects_(sh, data, started, budget);
    if (chk) log_('止まったことがある情報源を確認: ' + (chk.checked.join(' ') || 'なし') + ' / 追加 ' + chk.added + ' 件' + (chk.left ? '（残り ' + chk.left + ' か所）' : ''));
    addRuntime_(Date.now() - counted);
  } catch (e) {
    try { addRuntime_(Date.now() - (counted || started)); } catch (e2) {}
    log_('エラー: ' + e.message + '\n' + (e.stack || ''));
    throw e;
  } finally {
    lock.releaseLock();
  }
}

function readArticles_(sh) {
  var n = sh.getLastRow() - 1;
  var rows = n > 0 ? sh.getRange(2, 1, n, COLS.length).getValues() : [];
  var byId = {};
  rows.forEach(function (r) { byId[r[C.id]] = r; });
  return { rows: rows, byId: byId };
}

function writeArticles_(sh, data) {
  data.rows.sort(function (a, b) { return new Date(b[C['公開']]) - new Date(a[C['公開']]); });
  var old = sh.getLastRow() - 1;
  if (data.rows.length) {
    var out = data.rows.map(function (r) {
      return r.map(function (v) { return typeof v === 'string' && v.length > 49000 ? v.slice(0, 49000) : v; });
    });
    sh.getRange(2, 1, out.length, COLS.length).setValues(out);
  }
  if (old > data.rows.length) sh.getRange(data.rows.length + 2, 1, old - data.rows.length, COLS.length).clearContent();
}

function cleanup_(data) {
  var limit = Date.now() - CONFIG.KEEP_DAYS * 86400000;
  data.rows = data.rows.filter(function (r) { return new Date(r[C['公開']]).getTime() >= limit; });
  data.byId = {};
  data.rows.forEach(function (r) { data.byId[r[C.id]] = r; });
}

function addRuntime_(ms) {
  var props = PropertiesService.getScriptProperties();
  var day = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  var rt = JSON.parse(props.getProperty('RUNTIME') || '{}');
  if (rt.day !== day) rt = { day: day, ms: 0, runs: 0 };
  rt.ms += ms; rt.runs += 1;
  props.setProperty('RUNTIME', JSON.stringify(rt));
}

/**
 * この回に使ってよい時間を決める。1日の実行時間（無料アカウントは90分）を超えないよう、
 * 今日の残り時間を残りの回数で割って、1回の時間を短くする。null のときはこの回は休む。
 */
function runBudget_() {
  var props = PropertiesService.getScriptProperties();
  var now = new Date();
  var day = Utilities.formatDate(now, 'Asia/Tokyo', 'yyyy-MM-dd');
  var rt = JSON.parse(props.getProperty('RUNTIME') || '{}');
  var used = rt.day === day ? rt.ms : 0;
  var left = CONFIG.DAILY_RUNTIME_MS - used;
  if (left < 45 * 1000) {
    if (!rt.skipLogged || rt.skipLogged !== day) {
      rt.skipLogged = day; props.setProperty('RUNTIME', JSON.stringify(rt));
      log_('今日の実行時間が目安（' + Math.round(CONFIG.DAILY_RUNTIME_MS / 60000) + ' 分）に近いので、日付が変わるまで休みます');
    }
    return null;
  }
  var hh = +Utilities.formatDate(now, 'Asia/Tokyo', 'H'), mm = +Utilities.formatDate(now, 'Asia/Tokyo', 'm');
  var runsLeft = Math.max(1, Math.ceil(((24 - hh) * 60 - mm) / 30));
  var per = Math.min(CONFIG.RUN_LIMIT_MS, Math.max(45 * 1000, left / runsLeft * 0.9));
  return { total: per, collect: Math.min(CONFIG.COLLECT_LIMIT_MS, per * 0.5) };
}

// ==================================================================
// 収集
// ==================================================================

function collect_(data, started, budget) {
  budget = budget || { collect: CONFIG.COLLECT_LIMIT_MS };
  var props = PropertiesService.getScriptProperties();
  var now = Date.now();
  var susp = recoverInflight_(props, now);
  var last = JSON.parse(props.getProperty('LAST_FETCH') || '{}');
  var due = SOURCES.filter(function (s) {
    if (susp[s.id]) return false;  // 止まったことがある情報源は、あとで1か所ずつ確かめる
    var every = (s.every || 30) * 60000;
    return !last[s.id] || now - last[s.id] >= every - 5 * 60000;
  });
  // 長く取っていない情報源から順に。1回で取りに行く数にも上限を設け、残りは次の回にまわす
  due.sort(function (a, b) { return (last[a.id] || 0) - (last[b.id] || 0); });
  var plan = [], urlCount = 0;
  due.forEach(function (s) {
    var n = (s.urls || [s.url]).length;
    if (plan.length && urlCount + n > CONFIG.MAX_URLS_PER_RUN) return;
    plan.push(s); urlCount += n;
  });

  var ctx = newFetchCtx_(data, props, now);
  ctx.info.due = due.length;
  var timeUp = function () { return Date.now() - started > budget.collect; };

  var pos = 0;
  while (pos < plan.length) {
    if (timeUp()) break;
    // 情報源をまとめて取りに行く（1つの情報源の URL は同じまとまりに入れる）
    var chunk = [], nurl = 0;
    while (pos < plan.length) {
      var s0 = plan[pos], n0 = (s0.urls || [s0.url]).length;
      if (nurl && nurl + n0 > CONFIG.FETCH_CHUNK) break;
      chunk.push(s0); pos++; nurl += n0;
    }
    fetchChunk_(chunk, ctx, started);
  }
  ctx.info.left = due.length - pos;
  writeSourceStatus_(ctx.status);
  return ctx.info;
}

function newFetchCtx_(data, props, now) {
  return {
    data: data, props: props, now: now,
    status: readSourceStatus_(),
    last: JSON.parse(props.getProperty('LAST_FETCH') || '{}'),
    current: JSON.parse(props.getProperty('CURRENT') || '{}'),
    cutoff: now - CONFIG.FIRST_DAYS * 86400000,
    info: { added: 0, due: 0, done: 0, left: 0, slow: [] }
  };
}

/**
 * まとまり1つ分の情報源を取りに行き、読んで記事を足す。
 * 取りに行く前に「取得中」を残しておき、応答が返らず実行ごと止まったときは次の回で分かるようにする。
 */
function fetchChunk_(chunk, ctx, started) {
  var reqs = [], owners = [];
  chunk.forEach(function (s) {
    (s.urls || [s.url]).forEach(function (u) {
      reqs.push({ url: u, muteHttpExceptions: true, followRedirects: true, headers: { 'Accept': 'application/rss+xml, application/atom+xml, application/xml, application/json, text/xml, */*' } });
      owners.push(s);
    });
  });
  var ids = chunk.map(function (x) { return x.id; });
  var t0 = Date.now(); console.log('取得開始 ' + Math.round((t0 - started) / 1000) + '秒 ' + ids.join(' '));
  ctx.props.setProperty('INFLIGHT', JSON.stringify({ ids: ids, at: t0 }));
  var responses;
  try {
    responses = UrlFetchApp.fetchAll(reqs);
  } catch (e) {
    // 1件の失敗で全体が止まらないよう、1件ずつ取り直す
    responses = reqs.map(function (q) {
      try { return UrlFetchApp.fetch(q.url, q); } catch (e2) { return null; }
    });
  }
  ctx.props.deleteProperty('INFLIGHT');
  var ft = Date.now() - t0; console.log('取得終了 ' + Math.round(ft / 1000) + '秒');
  if (ft > 20000) ctx.info.slow.push('取得 ' + Math.round(ft / 1000) + ' 秒（' + ids.join(' ') + '）');

  // 情報源ごとに、全部の URL を読んでから記録する
  var bySrc = {};
  responses.forEach(function (res, idx) {
    var s = owners[idx];
    (bySrc[s.id] = bySrc[s.id] || { s: s, res: [] }).res.push(res);
  });
  var okIds = [];
  chunk.forEach(function (s) {
    var st = ctx.status[s.id] || (ctx.status[s.id] = { id: s.id, name: s.name });
    st.tried = new Date();
    var t1 = Date.now();
    var items = [], okAny = false, errMsg = '';
    (bySrc[s.id] ? bySrc[s.id].res : []).forEach(function (res) {
      if (!res) { errMsg = errMsg || '取得できず'; return; }
      var code = res.getResponseCode();
      if (code >= 400) { errMsg = errMsg || 'HTTP ' + code; return; }
      try {
        items = items.concat(s.kind === 'kev' ? parseKev_(res.getContentText()) : parseFeed_(decode_(res)));
        okAny = true;
      } catch (e) {
        errMsg = errMsg || '読めず: ' + String(e.message).slice(0, 80);
      }
    });
    var pt = Date.now() - t1; console.log(s.id + ' 読み取り ' + pt + 'ms ' + (okAny ? items.length + '件' : errMsg));
    if (pt > 5000) ctx.info.slow.push(s.id + ' 読み取り ' + Math.round(pt / 1000) + ' 秒');
    ctx.last[s.id] = ctx.now;
    if (!okAny) { st.result = errMsg || '取得できず'; return; }
    st.ok = new Date(); st.result = errMsg ? 'OK（一部 ' + errMsg + '）' : 'OK'; st.count = items.length;
    ctx.info.done++;
    ctx.info.added += addItems_(ctx.data, s, items, ctx.now, ctx.cutoff, ctx.current);
    okIds.push(s.id);
  });
  // まとまりごとに残す（あとで実行が止まっても、取り終えた情報源をくり返さない）
  ctx.props.setProperty('CURRENT', JSON.stringify(ctx.current));
  ctx.props.setProperty('LAST_FETCH', JSON.stringify(ctx.last));
  return okIds;
}

/**
 * 前の回が「取得中」のまま止まっていたら、そのまとまりの情報源を「止まったことがある」として記録する。
 * 1か所だけで取りに行って止まった情報源は、しばらく休ませる。
 */
function recoverInflight_(props, now) {
  var susp = JSON.parse(props.getProperty('SUSPECT') || '{}');
  var raw = props.getProperty('INFLIGHT');
  if (raw) {
    var f = {};
    try { f = JSON.parse(raw); } catch (e) {}
    var ids = f.ids || [];
    ids.forEach(function (id) {
      var x = susp[id] || (susp[id] = { n: 0 });
      x.n++;
      if (ids.length === 1) x.until = now + CONFIG.HANG_REST_MS;
    });
    props.setProperty('SUSPECT', JSON.stringify(susp));
    props.deleteProperty('INFLIGHT');
    log_('前の回は、次の情報源を取りに行ったまま止まりました: ' + ids.join(' ') +
      (ids.length === 1 ? '（' + Math.round(CONFIG.HANG_REST_MS / 3600000) + ' 時間休ませます）' : '（1か所ずつ確かめます）'));
  }
  return susp;
}

/**
 * 止まったことがある情報源を、ほかの作業を全部保存したあとで1か所ずつ取りに行く。
 * ここで止まっても失うものはなく、次の回でその情報源を休ませる。
 */
function checkSuspects_(sh, data, started, budget) {
  var props = PropertiesService.getScriptProperties();
  var now = Date.now();
  var susp = JSON.parse(props.getProperty('SUSPECT') || '{}');
  var byId = {}; SOURCES.forEach(function (s) { byId[s.id] = s; });
  Object.keys(susp).forEach(function (id) { if (!byId[id]) delete susp[id]; });
  if (!Object.keys(susp).length) return null;
  var cands = Object.keys(susp).filter(function (id) { return !susp[id].until || susp[id].until <= now; });
  cands.sort(function (a, b) { return susp[a].n - susp[b].n; });
  var ctx = newFetchCtx_(data, props, now);
  var resting = Object.keys(susp).filter(function (id) { return susp[id].until > now; });
  resting.forEach(function (id) {
    var st = ctx.status[id] || (ctx.status[id] = { id: id, name: byId[id].name });
    st.result = '応答がなく止まるため休止中（' + Utilities.formatDate(new Date(susp[id].until), 'Asia/Tokyo', 'M/d H:mm') + ' まで）';
  });
  if (!cands.length) { writeSourceStatus_(ctx.status); return null; }
  var checked = [];
  for (var i = 0; i < cands.length && checked.length < CONFIG.SUSPECT_PER_RUN; i++) {
    // 時間が残っていなくても1か所は確かめる（ただし6分の上限に近いときはやめる）
    var el = Date.now() - started;
    if (el > 300000 || (checked.length && el > budget.total)) break;
    var id = cands[i];
    fetchChunk_([byId[id]], ctx, started);
    delete susp[id];
    props.setProperty('SUSPECT', JSON.stringify(susp));
    checked.push(id);
  }
  writeSourceStatus_(ctx.status);
  if (ctx.info.added) {
    cleanup_(data);
    writeArticles_(sh, data);
    saveSnapshot_(buildSnapshot_(data));
  }
  return { checked: checked, added: ctx.info.added, left: Object.keys(susp).length };
}

/** 1つの情報源から読んだ記事を行にして足す。足した件数を返す */
function addItems_(data, s, items, now, cutoff, current) {
  var inc = s.inc ? new RegExp(s.inc, 'i') : null;
  var exc = s.exc ? new RegExp(s.exc) : null;
  var seen = s.current ? [] : null;
  var added = 0;
  items.forEach(function (it) {
    if (!it.link || !it.title) return;
    var text = it.title + ' ' + (it.desc || '');
    if (inc && !inc.test(text)) return;
    if (exc && exc.test(it.title)) return;
    if (s.urlInc && it.link.indexOf(s.urlInc) < 0) return;
    if (s.urlExc && it.link.indexOf(s.urlExc) >= 0) return;
    var url = normUrl_(it.link);
    var id = s.id + ':' + hash_(url + (s.kind === 'kev' ? it.title : ''));
    if (seen) seen.push(id);
    var pub = it.date && !isNaN(it.date) ? it.date : new Date();
    if (pub.getTime() > now + 3600000) pub = new Date();
    var exist = data.byId[id];
    if (exist) {
      // 障害の続報などで説明文が変わったら、要約を作り直す
      var nd = cut_(it.desc || '', CONFIG.DESC_CHARS);
      if (s.group === 'outage' && nd && nd !== exist[C['説明文']]) {
        exist[C['説明文']] = nd;
        if (exist[C['状態']] === 'done') exist[C['状態']] = 'new';
      }
      return;
    }
    if (pub.getTime() < cutoff) return;
    var row = COLS.map(function () { return ''; });
    row[C.id] = id;
    row[C['取得']] = new Date();
    row[C['公開']] = pub;
    row[C['情報源ID']] = s.id;
    row[C.URL] = url;
    row[C['見出し']] = cut_(clean_(it.title), 300);
    row[C['説明文']] = cut_(it.desc || '', CONFIG.DESC_CHARS);
    if (s.disp === 'repost' || s.disp === 'raw') row[C['本文']] = cut_(it.content || it.desc || '', CONFIG.REPOST_CHARS);
    else if (s.page === false && it.content) row[C['本文']] = cut_(it.content, CONFIG.BODY_CHARS);
    row[C['状態']] = s.disp === 'title' ? 'skip' : 'new';
    if (s.urgent) row[C['重要度']] = '緊急';
    if (it.cves) row[C.CVE] = it.cves.join(' ');
    data.rows.push(row);
    data.byId[id] = row;
    added++;
  });
  if (seen) current[s.id] = seen;
  return added;
}

function readSourceStatus_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET_SOURCES);
  var out = {};
  if (sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues().forEach(function (r) {
      out[r[0]] = { id: r[0], name: r[1], ok: r[2], tried: r[3], result: r[4], count: r[5] };
    });
  }
  return out;
}

function writeSourceStatus_(status) {
  var sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET_SOURCES);
  var rows = SOURCES.map(function (s) {
    var st = status[s.id] || {};
    return [s.id, s.name, st.ok || '', st.tried || '', st.result || '未取得', st.count || 0];
  });
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 6).clearContent();
  sh.getRange(2, 1, rows.length, 6).setValues(rows);
}

/** 文字コードを見て本文を文字列にする（Shift_JIS や EUC-JP のページにも対応） */
function decode_(res) {
  var ct = String(res.getHeaders()['Content-Type'] || res.getHeaders()['content-type'] || '');
  var m = ct.match(/charset=([\w\-]+)/i);
  var cs = m ? m[1] : null;
  if (!cs) {
    var head = res.getBlob().getDataAsString('ISO-8859-1').slice(0, 2000);
    var m2 = head.match(/encoding=["']([\w\-]+)["']/i) || head.match(/charset=["']?([\w\-]+)/i);
    cs = m2 ? m2[1] : 'UTF-8';
  }
  try { return res.getContentText(cs); } catch (e) { return res.getContentText(); }
}

/**
 * RSS 1.0 / 2.0 / Atom を読む。速い正規表現で読み、読めなかったときだけ XML として読み直す
 * （大きなフィードを XML として読むと時間がかかり、6分の制限に当たるため）
 */
function parseFeed_(xml) {
  xml = xml.replace(/^\uFEFF/, '').replace(/^[^<]+/, '');
  var items = parseFeedRegex_(xml, CONFIG.FEED_MAX_ITEMS);
  if (items.length) return items;
  if (xml.length > CONFIG.XML_FALLBACK_MAX) throw new Error('記事が見つからない');
  items = parseFeedXml_(xml).slice(0, CONFIG.FEED_MAX_ITEMS);
  if (!items.length) throw new Error('記事が見つからない');
  return items;
}

function parseFeedXml_(xml) {
  var doc = XmlService.parse(xml);
  var root = doc.getRootElement();
  var out = [];
  var all = [];
  (function walk(el) {
    var n = el.getName();
    if (n === 'item' || n === 'entry') { all.push(el); return; }
    el.getChildren().forEach(walk);
  })(root);
  all.forEach(function (el) {
    var it = { title: '', link: '', desc: '', content: '', date: null };
    el.getChildren().forEach(function (c) {
      var n = c.getName(), v = c.getValue();
      if (n === 'title') it.title = v.trim();
      else if (n === 'link') {
        var href = c.getAttribute('href');
        var rel = c.getAttribute('rel');
        if (href && (!rel || rel.getValue() === 'alternate')) { if (!it.link) it.link = href.getValue(); }
        else if (!href && v.trim()) it.link = v.trim();
      }
      else if (n === 'guid' && !it.link && /^https?:/.test(v.trim())) it.link = v.trim();
      else if (n === 'description' || n === 'summary') it.desc = toText_(v);
      else if (n === 'encoded' || n === 'content') it.content = toText_(v);
      else if (n === 'pubDate' || n === 'date' || n === 'updated' || n === 'published' || n === 'issued') {
        var d = parseDate_(v);
        if (d && (!it.date || n === 'published' || n === 'pubDate')) it.date = d;
      }
    });
    if (!it.desc && it.content) it.desc = cut_(it.content, CONFIG.DESC_CHARS);
    out.push(it);
  });
  return out;
}

function parseFeedRegex_(xml, max) {
  var out = [];
  var re = /<(item|entry)\b[\s\S]*?<\/\1>/gi, m;
  while ((m = re.exec(xml)) && (!max || out.length < max)) {
    var b = m[0];
    var get = function (tag) {
      var r = new RegExp('<' + tag + '\\b[^>]*>([\\s\\S]*?)<\\/' + tag + '>', 'i').exec(b);
      return r ? r[1].replace(/^<!\[CDATA\[|\]\]>$/g, '').trim() : '';
    };
    var link = /<link\b[^>]*\/>/i.test(b) ? '' : get('link');
    if (!link) {
      // Atom の <link href> は rel="alternate" か rel なしを選ぶ
      var lre = /<link\b([^>]*)>/gi, lm;
      while ((lm = lre.exec(b))) {
        var href = /href=["']([^"']+)["']/i.exec(lm[1]);
        var rel = /rel=["']([^"']+)["']/i.exec(lm[1]);
        if (href && (!rel || rel[1] === 'alternate')) { link = href[1]; break; }
      }
    }
    if (!link) link = get('guid');
    var it = {
      title: toText_(get('title')),
      link: unescapeHtml_(link),
      desc: toText_(get('description') || get('summary')),
      content: toText_(get('content:encoded') || get('content')),
      date: parseDate_(get('pubDate') || get('dc:date') || get('published') || get('updated'))
    };
    if (!it.desc && it.content) it.desc = cut_(it.content, CONFIG.DESC_CHARS);
    out.push(it);
  }
  return out;
}

/** CISA KEV の JSON を記事の形にする（追加から7日以内だけ） */
function parseKev_(text) {
  var j = JSON.parse(text);
  var lim = Date.now() - 7 * 86400000;
  return (j.vulnerabilities || []).filter(function (v) {
    return new Date(v.dateAdded).getTime() >= lim;
  }).map(function (v) {
    var body = [
      v.vendorProject + ' ' + v.product + ': ' + v.vulnerabilityName,
      v.shortDescription,
      'Required action: ' + v.requiredAction,
      'Due date: ' + v.dueDate,
      'Known ransomware campaign use: ' + v.knownRansomwareCampaignUse
    ].join('\n');
    return {
      title: v.cveID + ' ' + v.vendorProject + ' ' + v.product + ' ' + v.vulnerabilityName,
      link: 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog?search_api_fulltext=' + encodeURIComponent(v.cveID),
      desc: v.shortDescription, content: body,
      date: new Date(v.dateAdded + 'T12:00:00Z'), cves: [v.cveID]
    };
  });
}

function parseDate_(v) {
  if (!v) return null;
  v = String(v).trim();
  var d = new Date(v);
  if (!isNaN(d)) return d;
  // Cisco などの独自形式に近いものを読む
  var m = v.match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  var m2 = v.match(/(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (m2) return new Date(+m2[1], +m2[2] - 1, +m2[3]);
  return null;
}

function toText_(html) {
  if (!html) return '';
  var s = String(html);
  // 二重にエスケープされた HTML（&lt;p&gt; など）は、先に戻してからタグを外す
  if (/&lt;[/]?[a-z][^&]*&gt;/i.test(s)) s = unescapeHtml_(s);
  return unescapeHtml_(s
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/p>|<\/li>|<\/h\d>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

function unescapeHtml_(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
    .replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(+d); })
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
}

function clean_(s) { return String(s).replace(/\s+/g, ' ').trim(); }
function cut_(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; }

function normUrl_(u) {
  u = String(u).trim();
  u = u.replace(/#.*$/, '');
  u = u.replace(/([?&])(utm_[a-z]+|fbclid|gclid|ref|cmpid)=[^&]*/gi, '$1').replace(/[?&]+$/, '').replace(/\?&/, '?');
  return u;
}

function hash_(s) {
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, s, Utilities.Charset.UTF_8);
  return d.slice(0, 6).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

// ==================================================================
// 要約（Gemini）
// ==================================================================

function geminiCount_() {
  var props = PropertiesService.getScriptProperties();
  var day = Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd');
  var c = JSON.parse(props.getProperty('GEMINI_COUNT') || '{}');
  if (c.day !== day) c = { day: day, n: 0, liteOut: false, gemmaOut: false };
  return c;
}
function saveGeminiCount_(c) { PropertiesService.getScriptProperties().setProperty('GEMINI_COUNT', JSON.stringify(c)); }

/** 使えるモデルを Gemini に聞いて選ぶ（1日1回だけ聞き直す） */
function pickModels_(force) {
  var props = PropertiesService.getScriptProperties();
  var cached = JSON.parse(props.getProperty('MODELS') || 'null');
  if (!force && cached && Date.now() - cached.at < 86400000) return cached;
  var fixed = props.getProperty('GEMINI_MODEL');
  var key = props.getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('API キーがまだ登録されていません');
  var res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', {
    headers: { 'x-goog-api-key': key }, muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error('モデル一覧を取れません（HTTP ' + res.getResponseCode() + '）: ' + res.getContentText().slice(0, 200));
  var models = (JSON.parse(res.getContentText()).models || []).filter(function (m) {
    return (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0;
  }).map(function (m) { return m.name.replace(/^models\//, ''); });
  var rank = function (name) {
    var v = (name.match(/(\d+(?:\.\d+)?)/) || [0, 0])[1];
    var pen = /preview|exp|tts|image|audio|live/.test(name) ? 0.5 : 0;
    return parseFloat(v) - pen;
  };
  var lite = models.filter(function (n) { return /flash-lite/.test(n) && !/tts|image|audio|live/.test(n); })
    .sort(function (a, b) { return rank(b) - rank(a); })[0] || null;
  var gemma = models.filter(function (n) { return /^gemma-4/.test(n); })
    .sort(function (a, b) { return (parseInt((b.match(/(\d+)b/) || [0, 0])[1]) || 0) - (parseInt((a.match(/(\d+)b/) || [0, 0])[1]) || 0); })[0]
    || models.filter(function (n) { return /^gemma/.test(n); }).sort().reverse()[0] || null;
  var out = { lite: fixed || lite, gemma: gemma, at: Date.now() };
  props.setProperty('MODELS', JSON.stringify(out));
  return out;
}

var PROMPT = [
  'あなたは日本の IT エンジニア向けセキュリティニュースの編集者です。',
  '渡された記事それぞれについて、日本語で次の項目を JSON で返してください。記事に書かれていないことは推測で足さず、わからない項目は空文字にしてください。',
  '- i: 渡された番号',
  '- title_ja: 日本語の見出し（40字以内。元が日本語ならほぼそのまま）',
  '- summary: 要約を3つの短い文で（各60字以内）。元の文章をそのまま写さず、自分の言葉でまとめる',
  '- what: 何が起きたか（20字以内）',
  '- impact: 影響・被害の規模（20字以内）',
  '- cause: 原因・手口（20字以内）',
  '- action: 利用者がとるべき対策（25字以内）',
  '- category: 「脆弱性」「攻撃・事件」「障害」「注意喚起」「その他」のどれか',
  '- importance: 「緊急」「重要」「なし」のどれか。緊急＝悪用が確認された脆弱性、公的機関の緊急の注意喚起、主要なクラウド・通信・決済サービスの大規模障害。重要＝CVSS 7.0以上、国内の大きな被害・漏えい、広く使われる製品の重大な不具合。それ以外はなし',
  '- topic: 同じ出来事をまとめるための英小文字の短いキー（例: cve-2026-1234 / aws-ec2-tokyo-outage / asahi-ransomware）。CVE があれば CVE 番号を使う',
  '- status: 障害の記事なら「発生」「続報」「復旧」のどれか。それ以外は「なし」',
  '- cves: 記事に出てくる CVE 番号の配列',
  '- products: 記事の対象になっている製品・サービス名の配列（英語の正式名、最大5個）'
].join('\n');

var SCHEMA = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      i: { type: 'INTEGER' }, title_ja: { type: 'STRING' },
      summary: { type: 'ARRAY', items: { type: 'STRING' } },
      what: { type: 'STRING' }, impact: { type: 'STRING' }, cause: { type: 'STRING' }, action: { type: 'STRING' },
      category: { type: 'STRING', enum: ['脆弱性', '攻撃・事件', '障害', '注意喚起', 'その他'] },
      importance: { type: 'STRING', enum: ['緊急', '重要', 'なし'] },
      topic: { type: 'STRING' },
      status: { type: 'STRING', enum: ['発生', '続報', '復旧', 'なし'] },
      cves: { type: 'ARRAY', items: { type: 'STRING' } },
      products: { type: 'ARRAY', items: { type: 'STRING' } }
    },
    required: ['i', 'title_ja', 'summary', 'category', 'importance', 'topic', 'status']
  }
};

/** 1回の呼び出しでまとめて要約する。jsonMode=false は Gemma 用（スキーマ指定なし） */
function callGemini_(model, items, jsonMode) {
  var key = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  var input = items.map(function (x) {
    return '### 記事 ' + x.i + '\n情報源: ' + x.src + '\n見出し: ' + x.title + '\n本文:\n' + x.text;
  }).join('\n\n');
  var body;
  if (jsonMode) {
    body = {
      systemInstruction: { parts: [{ text: PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: input }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.2 }
    };
  } else {
    body = {
      contents: [{ role: 'user', parts: [{ text: PROMPT + '\n出力は JSON の配列だけにし、前後に説明を書かないでください。\n\n' + input }] }],
      generationConfig: { temperature: 0.2 }
    };
  }
  var req = {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(body),
    headers: { 'x-goog-api-key': key }, muteHttpExceptions: true
  };
  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent';
  var res = UrlFetchApp.fetch(url, req);
  var code = res.getResponseCode();
  if (code === 500 || code === 503) {
    // Gemini 側の混雑。少し待って1回だけやり直す
    Utilities.sleep(3000);
    res = UrlFetchApp.fetch(url, req);
    code = res.getResponseCode();
  }
  if (code === 429) { var e = new Error('回数の上限'); e.quota = true; throw e; }
  if (code === 500 || code === 503) { var eb = new Error('Gemini が混雑しています（HTTP ' + code + '）。次の回にやり直します'); eb.busy = true; throw eb; }
  if (code === 401 || code === 403) { var ea = new Error('Gemini の API キーが使えなくなりました（HTTP ' + code + '）'); ea.auth = true; throw ea; }
  if (code !== 200) throw new Error('HTTP ' + code + ' ' + res.getContentText().slice(0, 300));
  var j = JSON.parse(res.getContentText());
  var text = ((((j.candidates || [])[0] || {}).content || {}).parts || []).map(function (p) { return p.text || ''; }).join('');
  var s = text.indexOf('['), e2 = text.lastIndexOf(']');
  if (s < 0 || e2 < s) throw new Error('答えが JSON になっていない');
  return JSON.parse(text.slice(s, e2 + 1));
}

/** 要約の順番を決める点数 */
// 要約する順番：基本は新しい順。緊急・マイ製品・障害は同じくらいの新しさの中で前に出す（時間に換算して足す）。
// 1週間より古い記事は、新しい記事がなくなってから回す。
function priority_(r, products) {
  var src = sourceById_(r[C['情報源ID']]) || {};
  var pub = new Date(r[C['公開']]).getTime();
  var age = isNaN(pub) ? 24 : Math.max(0, (Date.now() - pub) / 3600000);
  var s = -age;
  if (src.urgent || r[C['重要度']] === '緊急') s += 12;
  if (src.id === 'jpcert' && /注意喚起/.test(r[C['見出し']])) s += 12;
  var t = r[C['見出し']] + ' ' + r[C['説明文']];
  if (products.some(function (p) { return t.indexOf(p) >= 0; })) s += 12;
  if (src.group === 'outage') s += 6;
  if (src.pub) s += 2;
  if (age > 24 * 7) s -= 10000;
  return s;
}

var SRC_INDEX_ = null;
function sourceById_(id) {
  if (!SRC_INDEX_) { SRC_INDEX_ = {}; SOURCES.forEach(function (s) { SRC_INDEX_[s.id] = s; }); }
  return SRC_INDEX_[id];
}

function summarize_(data, started, budget) {
  var limit = (budget && budget.total) || CONFIG.RUN_LIMIT_MS;
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('GEMINI_API_KEY')) return 0;
  var products = JSON.parse(props.getProperty('MY_PRODUCTS') || 'null') || DEFAULT_PRODUCTS;
  var pending = data.rows.filter(function (r) { return r[C['状態']] === 'new' || r[C['状態']] === 'simple'; });
  if (!pending.length) return 0;
  pending.sort(function (a, b) { return priority_(b, products) - priority_(a, products); });

  var cnt = geminiCount_();
  var models;
  try { models = props.getProperty('GEMINI_OFF') ? {} : pickModels_(false); } catch (e) { log_('モデル選択: ' + e.message); models = {}; }
  var done = 0;
  var pos = 0;
  var liteBusy = false, allBusy = !!props.getProperty('GEMINI_OFF');
  while (pos < pending.length && Date.now() - started < limit) {
    var useLite = !liteBusy && models.lite && !cnt.liteOut && cnt.n < CONFIG.GEMINI_DAILY_LIMIT;
    var useGemma = !useLite && models.gemma && !cnt.gemmaOut;
    if (!useLite && !useGemma) break;
    var size = useLite ? CONFIG.BATCH_SIZE : CONFIG.GEMMA_BATCH_SIZE;
    var batch = pending.slice(pos, pos + size);
    pos += size;
    if (useLite) fillBodies_(batch);
    var items = batch.map(function (r, i) {
      var src = sourceById_(r[C['情報源ID']]) || {};
      var text = useLite ? (r[C['本文']] || r[C['説明文']]) : r[C['説明文']];
      return { i: i, src: src.name || '', title: r[C['見出し']], text: cut_(text, useLite ? CONFIG.BODY_CHARS : 900) };
    });
    var model = useLite ? models.lite : models.gemma;
    try {
      var out = callGemini_(model, items, useLite);
      if (useLite) cnt.n++;
      saveGeminiCount_(cnt);
      out.forEach(function (o) {
        var r = batch[o.i];
        if (!r) return;
        applySummary_(r, o, model);
        done++;
      });
    } catch (e) {
      if (e.quota) { if (useLite) cnt.liteOut = true; else cnt.gemmaOut = true; saveGeminiCount_(cnt); log_(model + ' が上限に達しました'); pos -= size; }
      else if (e.busy && useLite && models.gemma && !cnt.gemmaOut) { liteBusy = true; pos -= size; log_(model + ' が混雑しているので、この回は ' + models.gemma + ' で要約します'); }
      else if (e.auth) { props.setProperty('GEMINI_OFF', String(new Date())); allBusy = true; log_(e.message + '。要約を止めて、見出しの機械翻訳だけにします（新しいキーを登録すると再開します）'); break; }
      else { if (e.busy) allBusy = true; log_('要約エラー（' + model + '）: ' + e.message); if (useLite && !e.busy) cnt.n++; saveGeminiCount_(cnt); break; }
    }
  }
  // Gemini が使えない（上限・混雑）とき、古くなった英語の記事だけ簡易表示にする
  if (allBusy || (cnt.liteOut || cnt.n >= CONFIG.GEMINI_DAILY_LIMIT) && (cnt.gemmaOut || !models.gemma)) {
    var n = 0;
    pending.forEach(function (r) {
      if (n >= CONFIG.SIMPLE_PER_RUN || r[C['状態']] !== 'new' || Date.now() - started > limit + 20000) return;
      var age = Date.now() - new Date(r[C['取得']]).getTime();
      if (age < 30 * 60000) return;
      try {
        var ja = /[\u3040-\u30ff\u4e00-\u9fff]/.test(r[C['見出し']]);
        r[C['見出し_日本語']] = ja ? r[C['見出し']] : LanguageApp.translate(r[C['見出し']], '', 'ja');
        var d = cut_(r[C['説明文']], 200);
        r[C['要約']] = JSON.stringify(d ? [ja ? d : LanguageApp.translate(d, '', 'ja')] : []);
        r[C['状態']] = 'simple';
        n++;
      } catch (e) { n = CONFIG.SIMPLE_PER_RUN; }
    });
  }
  return done;
}

function applySummary_(r, o, model) {
  var src = sourceById_(r[C['情報源ID']]) || {};
  r[C['見出し_日本語']] = cut_(o.title_ja || r[C['見出し']], 120);
  r[C['要約']] = JSON.stringify((o.summary || []).slice(0, 4));
  r[C['要点']] = JSON.stringify({ what: o.what || '', impact: o.impact || '', cause: o.cause || '', action: o.action || '' });
  r[C['分類']] = src.group === 'outage' ? '障害' : (o.category || 'その他');
  var imp = o.importance || 'なし';
  if (src.urgent || r[C['重要度']] === '緊急') imp = '緊急';
  if (src.id === 'jpcert' && /注意喚起/.test(r[C['見出し']])) { imp = '緊急'; r[C['分類']] = '注意喚起'; }
  r[C['重要度']] = imp;
  r[C['話題キー']] = String(o.topic || '').toLowerCase().slice(0, 80);
  r[C['障害の状態']] = o.status && o.status !== 'なし' ? o.status : '';
  var cves = (o.cves || []).concat(String(r[C.CVE] || '').split(' ')).filter(function (x) { return /^CVE-\d{4}-\d+$/i.test(x); })
    .map(function (x) { return x.toUpperCase(); });
  r[C.CVE] = unique_(cves).slice(0, 20).join(' ');
  r[C['製品']] = (o.products || []).slice(0, 5).join(', ');
  r[C['モデル']] = model;
  r[C['状態']] = 'done';
  if (src.disp !== 'repost' && src.disp !== 'raw') r[C['本文']] = ''; // 本文は要約にだけ使い、残さない
}

/** 記事ページを取りに行き、本文の冒頭を一時的に入れる（要約のあと消す） */
function fillBodies_(batch) {
  var need = batch.filter(function (r) {
    var src = sourceById_(r[C['情報源ID']]) || {};
    return src.page !== false && src.disp !== 'repost' && String(r[C['本文']] || '').length < 800 && /^https?:/.test(r[C.URL]);
  });
  if (!need.length) return;
  var res;
  try {
    res = UrlFetchApp.fetchAll(need.map(function (r) { return { url: r[C.URL], muteHttpExceptions: true, followRedirects: true }; }));
  } catch (e) { return; }
  res.forEach(function (x, i) {
    if (!x || x.getResponseCode() !== 200) return;
    var ct = String(x.getHeaders()['Content-Type'] || '');
    if (ct && !/html/i.test(ct)) return;
    var html = decode_(x);
    var main = (html.match(/<article\b[\s\S]*?<\/article>/i) || html.match(/<main\b[\s\S]*?<\/main>/i) || html.match(/<body\b[\s\S]*?<\/body>/i) || [html])[0];
    main = main.replace(/<(nav|header|footer|aside|form|noscript|figure)\b[\s\S]*?<\/\1>/gi, ' ');
    var text = toText_(main);
    if (text.length > 200) need[i][C['本文']] = cut_(text, CONFIG.BODY_CHARS);
  });
}

function unique_(a) { var s = {}; return a.filter(function (x) { if (s[x]) return false; s[x] = 1; return true; }); }

// ==================================================================
// アプリに渡すデータ
// ==================================================================

function buildSnapshot_(data) {
  var props = PropertiesService.getScriptProperties();
  var lim = Date.now() - CONFIG.SNAPSHOT_DAYS * 86400000;
  var current = JSON.parse(props.getProperty('CURRENT') || '{}');
  var rows = data.rows.filter(function (r) { return new Date(r[C['公開']]).getTime() >= lim; })
    .sort(function (a, b) { return new Date(b[C['公開']]) - new Date(a[C['公開']]); })
    .slice(0, CONFIG.SNAPSHOT_MAX);

  var items = rows.map(function (r) {
    var src = sourceById_(r[C['情報源ID']]) || {};
    var st = r[C['障害の状態']] || '';
    if (src.current) st = (current[src.id] || []).indexOf(r[C.id]) >= 0 ? (st === '復旧' ? '続報' : (st || '発生')) : '復旧';
    if (src.group === 'outage' && !src.current) {
      var guess = guessOutageStatus_(r[C['見出し']] + ' ' + r[C['説明文']]);
      if (!st || guess === '復旧') st = guess; // 配信に「Resolved」などが出ていればそちらを優先
    }
    var it = {
      id: r[C.id], s: src.id, sn: src.name || r[C['情報源ID']], g: src.group || '', pub: !!src.pub,
      t: new Date(r[C['公開']]).toISOString(),
      u: r[C.URL], h: r[C['見出し_日本語']] || r[C['見出し']], ho: r[C['見出し']],
      c: r[C['分類']] || src.cat || (src.group === 'outage' ? '障害' : ''), imp: r[C['重要度']] || '',
      k: r[C['話題キー']] || '', st: st, cv: r[C.CVE] ? String(r[C.CVE]).split(' ') : [],
      pr: r[C['製品']] || '', d: src.disp || 'summary', state: r[C['状態']],
      sv: src.service || ''
    };
    if (r[C['要約']]) it.sm = safeJson_(r[C['要約']], []);
    if (r[C['要点']]) it.pt = safeJson_(r[C['要点']], null);
    if (it.d === 'desc') it.desc = r[C['説明文']];
    if (it.d === 'repost' || it.d === 'raw') { it.cr = src.credit || ''; it.hasBody = !!r[C['本文']]; }
    return it;
  });
  clusterItems_(items);

  var status = readSourceStatus_();
  var okCount = SOURCES.filter(function (s) {
    var st = status[s.id];
    return st && st.ok && Date.now() - new Date(st.ok).getTime() < ((s.every || 30) * 3 + 30) * 60000;
  }).length;
  var cnt = geminiCount_();
  var rt = JSON.parse(props.getProperty('RUNTIME') || '{}');
  var models = JSON.parse(props.getProperty('MODELS') || '{}');
  return {
    v: 1,
    updated: new Date().toISOString(),
    stats: {
      sourcesOk: okCount, sourcesTotal: SOURCES.length,
      gemini: cnt.n, geminiLimit: CONFIG.GEMINI_DAILY_LIMIT, liteOut: !!cnt.liteOut,
      model: models.lite || '', pending: data.rows.filter(function (r) { return r[C['状態']] === 'new'; }).length,
      runtimeMin: Math.round((rt.ms || 0) / 60000)
    },
    services: WATCHED_SERVICES,
    items: items
  };
}

function guessOutageStatus_(t) {
  if (/\[RESOLVED\]|operating normally|Resolved|Completed|復旧|解消|回復/i.test(t.slice(0, 300))) return '復旧';
  if (/Monitoring|Identified|Update|続報|第[二三四五]報/i.test(t.slice(0, 300))) return '続報';
  return '発生';
}

function safeJson_(s, def) { try { return JSON.parse(s); } catch (e) { return def; } }

/** 同じ話題の記事に同じ束IDを付ける（CVE・話題キー・見出しの似かた） */
function clusterItems_(items) {
  var parent = {};
  var find = function (x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  var join = function (a, b) { a = find(a); b = find(b); if (a !== b) parent[b] = a; };
  items.forEach(function (it) { parent[it.id] = it.id; });
  var byKey = {};
  items.forEach(function (it) {
    var keys = [];
    if (it.cv.length && it.cv.length <= 3) it.cv.forEach(function (c) { keys.push('cve:' + c); });
    if (it.k && it.k.length > 4) keys.push('k:' + it.k);
    if (it.g === 'outage') keys.push('o:' + it.s + ':' + normTitle_(it.ho).slice(0, 40));
    keys.forEach(function (k) { if (byKey[k]) join(byKey[k], it.id); else byKey[k] = it.id; });
  });
  // 見出しの似かた（2文字の組の重なり）。近い日付のものだけ比べる
  var grams = items.map(function (it) { return bigrams_(normTitle_(it.h)); });
  for (var i = 0; i < items.length; i++) {
    if (items[i].g === 'outage') continue;
    for (var j = i + 1; j < items.length && j < i + 150; j++) {
      if (items[j].g === 'outage') continue;
      if (Math.abs(new Date(items[i].t) - new Date(items[j].t)) > 3 * 86400000) continue;
      if (jaccard_(grams[i], grams[j]) >= 0.55) join(items[i].id, items[j].id);
    }
  }
  items.forEach(function (it) { it.cl = find(it.id); });
}

function normTitle_(t) {
  return String(t || '').replace(/【[^】]*】|\[[^\]]*\]|\([^)]*\)|（[^）]*）/g, '').replace(/[\s、。・「」『』:：,.!?！？"'-]/g, '').toLowerCase();
}
function bigrams_(s) { var o = {}; for (var i = 0; i < s.length - 1; i++) o[s.substr(i, 2)] = 1; return o; }
function jaccard_(a, b) {
  var ka = Object.keys(a), n = 0, kb = Object.keys(b).length;
  if (!ka.length || !kb) return 0;
  ka.forEach(function (k) { if (b[k]) n++; });
  return n / (ka.length + kb - n);
}

/** スナップショットは CacheService に分けて置く（Drive の権限を使わないため） */
function saveSnapshot_(snap) {
  var s = JSON.stringify(snap);
  var cache = CacheService.getScriptCache();
  var parts = {}, n = 0;
  for (var i = 0; i < s.length; i += 30000) { parts['snap_' + n] = s.slice(i, i + 30000); n++; }
  parts['snap_n'] = String(n);
  cache.putAll(parts, 21600);
}

function loadSnapshot_() {
  var cache = CacheService.getScriptCache();
  var n = parseInt(cache.get('snap_n') || '0', 10);
  if (n) {
    var keys = []; for (var i = 0; i < n; i++) keys.push('snap_' + i);
    var got = cache.getAll(keys);
    if (keys.every(function (k) { return got[k] != null; })) return keys.map(function (k) { return got[k]; }).join('');
  }
  var sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET_ARTICLES);
  var snap = buildSnapshot_(readArticles_(sh));
  saveSnapshot_(snap);
  return JSON.stringify(snap);
}

// ==================================================================
// ウェブアプリ（アプリからの読み出し）
// ==================================================================

function doGet(e) {
  var p = (e && e.parameter) || {};
  var key = PropertiesService.getScriptProperties().getProperty('APP_KEY');
  var out;
  if (!key || p.key !== key) {
    out = JSON.stringify({ error: '合言葉が違います' });
  } else if (p.action === 'article') {
    out = JSON.stringify(articleBody_(p.id));
  } else {
    out = loadSnapshot_();
  }
  if (p.cb && /^[A-Za-z_$][\w$]{0,40}$/.test(p.cb)) {
    return ContentService.createTextOutput(p.cb + '(' + out + ')').setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(out).setMimeType(ContentService.MimeType.JSON);
}

/** 転載できる記事の本文と日本語訳（日本語訳は最初に開いたときに作って残す） */
function articleBody_(id) {
  var sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET_ARTICLES);
  var n = sh.getLastRow() - 1;
  if (n < 1) return { error: '記事がありません' };
  var ids = sh.getRange(2, 1, n, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (ids[i][0] !== id) continue;
    var r = sh.getRange(i + 2, 1, 1, COLS.length).getValues()[0];
    var src = sourceById_(r[C['情報源ID']]) || {};
    if (src.disp !== 'repost' && src.disp !== 'raw') return { error: 'この記事は本文を出せません' };
    var body = r[C['本文']] || r[C['説明文']];
    var tr = r[C['翻訳']];
    var ja = /[\u3040-\u30ff\u4e00-\u9fff]/.test(body.slice(0, 200));
    if (src.disp === 'repost' && !tr && !ja && body) {
      try {
        tr = body.match(/[\s\S]{1,4500}(\n|$)/g).map(function (c) { return LanguageApp.translate(c, '', 'ja'); }).join('\n');
        sh.getRange(i + 2, C['翻訳'] + 1).setValue(cut_(tr, 40000));
      } catch (e) { tr = ''; }
    }
    return { id: id, body: body, ja: ja ? body : (tr || ''), credit: src.credit || '' };
  }
  return { error: '記事が見つかりません' };
}
