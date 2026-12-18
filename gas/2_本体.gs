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
  RUN_LIMIT_MS: 4 * 60 * 1000, // 1回の実行で使う時間の上限（GAS は6分で止まる）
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
  try {
    var sh = setupSheets_();
    var data = readArticles_(sh);
    var added = collect_(data, started);
    var summarized = summarize_(data, started);
    cleanup_(data);
    writeArticles_(sh, data);
    var snap = buildSnapshot_(data);
    saveSnapshot_(snap);
    addRuntime_(Date.now() - started);
    log_('追加 ' + added + ' 件 / 要約 ' + summarized + ' 件 / ' + Math.round((Date.now() - started) / 1000) + ' 秒');
  } catch (e) {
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

// ==================================================================
// 収集
// ==================================================================

function collect_(data, started) {
  var props = PropertiesService.getScriptProperties();
  var last = JSON.parse(props.getProperty('LAST_FETCH') || '{}');
  var now = Date.now();
  var due = SOURCES.filter(function (s) {
    var every = (s.every || 30) * 60000;
    return !last[s.id] || now - last[s.id] >= every - 5 * 60000;
  });
  var reqs = [], owners = [];
  due.forEach(function (s) {
    (s.urls || [s.url]).forEach(function (u) {
      reqs.push({ url: u, muteHttpExceptions: true, followRedirects: true, headers: { 'Accept': 'application/rss+xml, application/atom+xml, application/xml, application/json, text/xml, */*' } });
      owners.push(s);
    });
  });
  var responses = [];
  for (var k = 0; k < reqs.length; k += 40) {
    try {
      responses = responses.concat(UrlFetchApp.fetchAll(reqs.slice(k, k + 40)));
    } catch (e) {
      // 1件の失敗で全体が止まらないよう、1件ずつ取り直す
      reqs.slice(k, k + 40).forEach(function (q) {
        try { responses.push(UrlFetchApp.fetch(q.url, q)); } catch (e2) { responses.push(null); }
      });
    }
  }
  var status = readSourceStatus_();
  var cutoff = now - CONFIG.FIRST_DAYS * 86400000;
  var added = 0;
  var current = JSON.parse(props.getProperty('CURRENT') || '{}');
  var seenCurrent = {};

  responses.forEach(function (res, idx) {
    var s = owners[idx];
    var st = status[s.id] || (status[s.id] = { id: s.id, name: s.name });
    st.tried = new Date();
    if (!res) { st.result = '取得できず'; return; }
    var code = res.getResponseCode();
    if (code >= 400) { st.result = 'HTTP ' + code; return; }
    var items;
    try {
      items = s.kind === 'kev' ? parseKev_(res.getContentText()) : parseFeed_(decode_(res));
    } catch (e) {
      st.result = '読めず: ' + e.message.slice(0, 80);
      return;
    }
    st.ok = new Date(); st.result = 'OK'; st.count = items.length;
    last[s.id] = now;
    if (s.current) seenCurrent[s.id] = seenCurrent[s.id] || [];
    items.forEach(function (it) {
      if (!it.link || !it.title) return;
      var text = it.title + ' ' + (it.desc || '');
      if (s.inc && !new RegExp(s.inc, 'i').test(text)) return;
      if (s.exc && new RegExp(s.exc).test(it.title)) return;
      if (s.urlInc && it.link.indexOf(s.urlInc) < 0) return;
      if (s.urlExc && it.link.indexOf(s.urlExc) >= 0) return;
      var url = normUrl_(it.link);
      var id = s.id + ':' + hash_(url + (s.kind === 'kev' ? it.title : ''));
      if (s.current) seenCurrent[s.id].push(id);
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
  });
  Object.keys(seenCurrent).forEach(function (k) { current[k] = seenCurrent[k]; });
  props.setProperty('CURRENT', JSON.stringify(current));
  props.setProperty('LAST_FETCH', JSON.stringify(last));
  writeSourceStatus_(status);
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

/** RSS 1.0 / 2.0 / Atom を読む。XML として読めないときは正規表現で読む */
function parseFeed_(xml) {
  xml = xml.replace(/^\uFEFF/, '').replace(/^[^<]+/, '');
  try {
    return parseFeedXml_(xml);
  } catch (e) {
    return parseFeedRegex_(xml);
  }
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

function parseFeedRegex_(xml) {
  var out = [];
  var re = /<(item|entry)\b[\s\S]*?<\/\1>/gi, m;
  while ((m = re.exec(xml))) {
    var b = m[0];
    var get = function (tag) {
      var r = new RegExp('<' + tag + '\\b[^>]*>([\\s\\S]*?)<\\/' + tag + '>', 'i').exec(b);
      return r ? r[1].replace(/^<!\[CDATA\[|\]\]>$/g, '').trim() : '';
    };
    var link = get('link');
    if (!link) { var h = /<link\b[^>]*href=["']([^"']+)["']/i.exec(b); link = h ? h[1] : ''; }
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
  if (!out.length) throw new Error('記事が見つからない');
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
  return unescapeHtml_(String(html)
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
  var res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(body),
    headers: { 'x-goog-api-key': key }, muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  if (code === 429) { var e = new Error('回数の上限'); e.quota = true; throw e; }
  if (code !== 200) throw new Error('HTTP ' + code + ' ' + res.getContentText().slice(0, 300));
  var j = JSON.parse(res.getContentText());
  var text = ((((j.candidates || [])[0] || {}).content || {}).parts || []).map(function (p) { return p.text || ''; }).join('');
  var s = text.indexOf('['), e2 = text.lastIndexOf(']');
  if (s < 0 || e2 < s) throw new Error('答えが JSON になっていない');
  return JSON.parse(text.slice(s, e2 + 1));
}

/** 要約の順番を決める点数 */
function priority_(r, products) {
  var s = 0;
  var src = sourceById_(r[C['情報源ID']]) || {};
  if (src.urgent || r[C['重要度']] === '緊急') s += 100;
  if (src.id === 'jpcert' && /注意喚起/.test(r[C['見出し']])) s += 100;
  if (src.group === 'outage') s += 60;
  var t = r[C['見出し']] + ' ' + r[C['説明文']];
  if (products.some(function (p) { return t.indexOf(p) >= 0; })) s += 50;
  if (src.pub) s += 20;
  var age = (Date.now() - new Date(r[C['公開']]).getTime()) / 3600000;
  s += Math.max(0, 48 - age) / 2;
  if (r[C['状態']] === 'simple') s -= 30;
  return s;
}

var SRC_INDEX_ = null;
function sourceById_(id) {
  if (!SRC_INDEX_) { SRC_INDEX_ = {}; SOURCES.forEach(function (s) { SRC_INDEX_[s.id] = s; }); }
  return SRC_INDEX_[id];
}

function summarize_(data, started) {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('GEMINI_API_KEY')) return 0;
  var products = JSON.parse(props.getProperty('MY_PRODUCTS') || 'null') || DEFAULT_PRODUCTS;
  var pending = data.rows.filter(function (r) { return r[C['状態']] === 'new' || r[C['状態']] === 'simple'; });
  if (!pending.length) return 0;
  pending.sort(function (a, b) { return priority_(b, products) - priority_(a, products); });

  var cnt = geminiCount_();
  var models;
  try { models = pickModels_(false); } catch (e) { log_('モデル選択: ' + e.message); models = {}; }
  var done = 0;
  var pos = 0;
  while (pos < pending.length && Date.now() - started < CONFIG.RUN_LIMIT_MS) {
    var useLite = models.lite && !cnt.liteOut && cnt.n < CONFIG.GEMINI_DAILY_LIMIT;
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
      else { log_('要約エラー（' + model + '）: ' + e.message); if (useLite) cnt.n++; saveGeminiCount_(cnt); break; }
    }
  }
  // Gemini が使えないとき、古くなった英語の記事だけ簡易表示にする
  if ((cnt.liteOut || cnt.n >= CONFIG.GEMINI_DAILY_LIMIT) && (cnt.gemmaOut || !models.gemma)) {
    var n = 0;
    pending.forEach(function (r) {
      if (n >= CONFIG.SIMPLE_PER_RUN || r[C['状態']] !== 'new' || Date.now() - started > CONFIG.RUN_LIMIT_MS + 30000) return;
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
