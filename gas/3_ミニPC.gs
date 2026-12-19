/**
 * ミニPC（ローカル AI）で要約するための受け渡し口
 *
 * ミニPC が30分ごとに、このウェブアプリへ POST して
 *   1. action: 'pending'  … まだ要約していない記事を受け取る
 *   2. action: 'results'  … ローカル AI の要約を返す
 * を行う。家の側はポートを開けず、ミニPC から取りに来る形にする。
 * 合言葉は iPhone 用（APP_KEY）とは別の WORKER_KEY を使う（読むだけの iPhone の合言葉で書き込めないように）。
 */

var WORKER = {
  SHEET: 'ミニPC設定',
  MAX_ITEMS: 20,      // 1回で渡す記事の上限
  LOCK_WAIT_MS: 30000 // 30分ごとの収集と重なったときに待つ時間
};

/** ミニPC 用の合言葉と URL を「ミニPC設定」シートに書く（合言葉が入るので、使い終わったら消す） */
function makeWorkerSetup() {
  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty('WORKER_KEY');
  if (!key) { key = makeKey_() + makeKey_().slice(0, 8); props.setProperty('WORKER_KEY', key); }
  var url = props.getProperty('WEBAPP_URL');
  if (!url || url.slice(-5) !== '/exec') throw new Error('スクリプト プロパティ WEBAPP_URL（末尾が /exec の URL）がありません');
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(WORKER.SHEET) || ss.insertSheet(WORKER.SHEET);
  sh.clear();
  sh.getRange(1, 1, 6, 1).setValues([
    ['ミニPC の要約スクリプトの設定ファイルに、下の2つを書き写してください。'],
    ['GAS_URL（つなぐ先）'],
    [url],
    ['WORKER_KEY（ミニPC 用の合言葉。iPhone の合言葉とは別）'],
    [key],
    ['書き写したら、Claude に「ミニPC設定シートを消して」と伝えるか、このシートを削除してください。']
  ]);
  console.log('ミニPC設定シートを書きました（合言葉はシートにだけ書き、ログには出しません）');
}

function clearWorkerSetup() {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(WORKER.SHEET);
  if (sh) ss.deleteSheet(sh);
}

/** ミニPC の合言葉を作り直す（漏れたかもしれないとき）。作り直したら makeWorkerSetup でシートに書き直す */
function resetWorkerKey() {
  PropertiesService.getScriptProperties().setProperty('WORKER_KEY', makeKey_() + makeKey_().slice(0, 8));
  console.log('ミニPC の合言葉を作り直しました');
}

/**
 * ミニPC が自分で作った合言葉を登録できる時間を開ける（合言葉をチャットやシートに出さずに渡すため）。
 * 開いている間に1回だけ登録でき、登録したら閉じる。
 */
function openWorkerPairing() {
  PropertiesService.getScriptProperties().setProperty('PAIR_UNTIL', String(Date.now() + 24 * 3600 * 1000));
  console.log('ミニPC の合言葉を登録できる時間を24時間開けました（1回だけ）');
}

function closeWorkerPairing() {
  PropertiesService.getScriptProperties().deleteProperty('PAIR_UNTIL');
}

/** 登録：{ action: 'register', new_key: '32〜128文字の英数字と - _' } */
function workerRegister_(body) {
  var props = PropertiesService.getScriptProperties();
  var until = parseInt(props.getProperty('PAIR_UNTIL') || '0', 10);
  if (!until || Date.now() > until) return { ok: false, error: 'pairing closed' };
  var k = typeof body.new_key === 'string' ? body.new_key : '';
  if (k.length < 32 || k.length > 128 || /[^A-Za-z0-9_-]/.test(k)) return { ok: false, error: 'bad key' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(WORKER.LOCK_WAIT_MS)) return { ok: false, error: 'busy', retry: true };
  try {
    if (!props.getProperty('PAIR_UNTIL')) return { ok: false, error: 'pairing closed' };
    props.setProperty('WORKER_KEY', k);
    props.deleteProperty('PAIR_UNTIL');
    var fp = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, k).slice(0, 4)
      .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
    log_('ミニPC の合言葉を登録しました（指紋 ' + fp + '）');
    return { ok: true, fingerprint: fp };
  } finally {
    lock.releaseLock();
  }
}

function doPost(e) {
  var res;
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var key = PropertiesService.getScriptProperties().getProperty('WORKER_KEY');
    if (body.action === 'register') {
      res = workerRegister_(body);
    } else if (!key || typeof body.key !== 'string' || body.key !== key) {
      res = { ok: false, error: 'auth' };
    } else if (body.action === 'pending') {
      res = workerPending_(body);
    } else if (body.action === 'results') {
      res = workerResults_(body);
    } else {
      res = { ok: false, error: 'unknown action' };
    }
  } catch (err) {
    res = { ok: false, error: String(err && err.message || err).slice(0, 200) };
  }
  return ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON);
}

/** まだ要約していない記事を、要約してほしい順に渡す */
function workerPending_(body) {
  var limit = Math.max(1, Math.min(WORKER.MAX_ITEMS, parseInt(body.limit, 10) || 10));
  var sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET_ARTICLES);
  var data = readArticles_(sh);
  var props = PropertiesService.getScriptProperties();
  var products = JSON.parse(props.getProperty('MY_PRODUCTS') || 'null') || DEFAULT_PRODUCTS;
  var pending = data.rows.filter(function (r) { return r[C['状態']] === 'new' || r[C['状態']] === 'simple'; });
  pending.sort(function (a, b) { return priority_(b, products) - priority_(a, products); });
  var batch = pending.slice(0, limit);
  if (body.fetch_pages !== false) { try { fillBodies_(batch); } catch (e) {} }
  var items = batch.map(function (r) {
    var src = sourceById_(r[C['情報源ID']]) || {};
    return {
      id: r[C.id],
      source: src.name || r[C['情報源ID']],
      group: src.group || '',
      title: r[C['見出し']],
      text: cut_(r[C['本文']] || r[C['説明文']], CONFIG.BODY_CHARS),
      url: r[C.URL],
      published: r[C['公開']] instanceof Date ? r[C['公開']].toISOString() : String(r[C['公開']])
    };
  });
  props.setProperty('WORKER_LAST', JSON.stringify({ at: new Date().toISOString(), action: 'pending', n: items.length }));
  return { ok: true, prompt: PROMPT, items: items, left: Math.max(0, pending.length - items.length) };
}

var WORKER_ENUM = {
  category: ['脆弱性', '攻撃・事件', '障害', '注意喚起', 'その他'],
  importance: ['緊急', '重要', 'なし'],
  status: ['発生', '続報', '復旧', 'なし']
};

/** ローカル AI の答えを、Gemini の答えと同じ形にそろえる（中身は信用しない前提で長さと値を絞る） */
function cleanWorkerResult_(o) {
  var s = function (v, n) { return cut_(typeof v === 'string' ? v : '', n); };
  var arr = function (v, n, m) { return (Array.isArray(v) ? v : []).filter(function (x) { return typeof x === 'string' && x; }).slice(0, n).map(function (x) { return cut_(x, m); }); };
  var pick = function (v, list, d) { return list.indexOf(v) >= 0 ? v : d; };
  return {
    title_ja: s(o.title_ja, 120),
    summary: arr(o.summary, 4, 200),
    what: s(o.what, 60), impact: s(o.impact, 60), cause: s(o.cause, 60), action: s(o.action, 80),
    category: pick(o.category, WORKER_ENUM.category, 'その他'),
    importance: pick(o.importance, WORKER_ENUM.importance, 'なし'),
    topic: s(o.topic, 80).toLowerCase().replace(/[^a-z0-9_.-]/g, '-'),
    status: pick(o.status, WORKER_ENUM.status, 'なし'),
    cves: arr(o.cves, 20, 30),
    products: arr(o.products, 5, 60)
  };
}

/** ローカル AI の要約を記事に書き込む */
function workerResults_(body) {
  var results = Array.isArray(body.results) ? body.results.slice(0, 50) : [];
  var model = 'local:' + String(body.model || 'unknown').replace(/[^A-Za-z0-9_.:/-]/g, '').slice(0, 60);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(WORKER.LOCK_WAIT_MS)) return { ok: false, error: 'busy', retry: true };
  try {
    var sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET_ARTICLES);
    var data = readArticles_(sh);
    var saved = 0, unknown = [], skipped = [];
    results.forEach(function (o) {
      if (!o || typeof o.id !== 'string') return;
      var r = data.byId[o.id];
      if (!r) { unknown.push(String(o.id).slice(0, 80)); return; }
      if (r[C['状態']] === 'done') { skipped.push(o.id); return; }
      var c = cleanWorkerResult_(o);
      if (!c.title_ja || !c.summary.length) { skipped.push(o.id); return; }
      applySummary_(r, c, model);
      saved++;
    });
    if (saved) {
      cleanup_(data);
      writeArticles_(sh, data);
      saveSnapshot_(buildSnapshot_(data));
      log_('ミニPC で要約 ' + saved + ' 件（' + model + '）' + (skipped.length ? ' / 飛ばし ' + skipped.length + ' 件' : ''));
    }
    PropertiesService.getScriptProperties().setProperty('WORKER_LAST', JSON.stringify({ at: new Date().toISOString(), action: 'results', n: saved, model: model }));
    return { ok: true, saved: saved, skipped: skipped, unknown: unknown };
  } finally {
    lock.releaseLock();
  }
}
