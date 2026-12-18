/* セキュリティ速報（画面側）
 * GAS が作ったまとめ（JSON）を読んで表示するだけの、ビルド不要の Web アプリです。
 * GAS の URL と合言葉はこの端末（localStorage）にだけ保存します。リポジトリには入れません。
 */
(function () {
  'use strict';

  var VERSION = '1.0.1';
  var LS = 'sn.';
  var PAGE = 60;

  // ---------- 保存まわり ----------
  function load(k, def) { try { var v = localStorage.getItem(LS + k); return v == null ? def : JSON.parse(v); } catch (e) { return def; } }
  function save(k, v) { try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch (e) { /* 容量不足などは無視 */ } }

  var DEFAULT_PRODUCTS = ['Windows Server', 'Microsoft 365', 'AWS', 'Azure', 'FortiGate', 'SEPM', 'Zabbix', 'Box', 'VMware'];

  // マイ製品の言いかえ（記事にこの言葉が出たら、その製品の記事とみなす）
  var ALIASES = {
    'windows server': ['windows server', 'windows', 'active directory', 'wsus', 'hyper-v', 'iis', 'rdp', 'リモートデスクトップ'],
    'microsoft 365': ['microsoft 365', 'office 365', 'm365', 'exchange online', 'exchange', 'teams', 'sharepoint', 'onedrive', 'outlook', 'entra'],
    'aws': ['aws', 'amazon web services', 'amazon ec2', 'ec2', 'amazon s3', 'aws lambda', 'cloudfront'],
    'azure': ['azure', 'entra id', 'azure ad'],
    'fortigate': ['fortigate', 'fortios', 'fortinet', 'fortiproxy', 'fortimanager', 'fortianalyzer', 'fortiweb', 'forticlient'],
    'sepm': ['sepm', 'symantec endpoint', 'symantec', 'broadcom endpoint'],
    'zabbix': ['zabbix'],
    'box': ['box'],
    'vmware': ['vmware', 'esxi', 'vcenter', 'vsphere', 'workstation pro', 'aria']
  };

  var state = {
    snap: load('cache', null),
    demo: false,
    loading: false,
    error: '',
    fetchedAt: load('fetchedAt', 0),
    tab: 'top',
    shown: PAGE,
    q: '',
    body: {},       // 記事ID → 本文（転載できる記事だけ）
    view: {}        // 記事ID → 要約/日本語訳/原文 の切り替え
  };

  var settings = {
    url: load('url', ''),
    key: load('key', ''),
    products: load('products', DEFAULT_PRODUCTS.slice()),
    large: load('large', false)
  };
  if (settings.large) document.documentElement.classList.add('large');

  // ---------- 小さな道具 ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function safeUrl(u) { u = String(u || ''); return /^https?:\/\//i.test(u) ? u : ''; }
  function $(sel) { return document.querySelector(sel); }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function ago(t) {
    var d = new Date(t), diff = (Date.now() - d) / 60000;
    if (isNaN(diff)) return '';
    if (diff < 1) return 'たったいま';
    if (diff < 60) return Math.floor(diff) + '分前';
    if (diff < 24 * 60) return Math.floor(diff / 60) + '時間前';
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function hm(t) { var d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function fullTime(t) { var d = new Date(t); return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm(t); }
  function isJa(s) { return /[\u3040-\u30ff\u4e00-\u9fff]/.test(String(s || '')); }
  function toast(msg) {
    var el = document.createElement('div');
    el.className = 'toast'; el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 2400);
  }

  var CAT = {
    '脆弱性': { color: 'var(--c-vuln)', sq: '脆弱性' },
    '攻撃・事件': { color: 'var(--c-attack)', sq: '攻撃\n事件' },
    '障害': { color: 'var(--c-outage)', sq: '障害' },
    '注意喚起': { color: 'var(--c-alert)', sq: '注意\n喚起' },
    'その他': { color: 'var(--c-other)', sq: 'その他' }
  };
  function cat(it) { return CAT[it.c] || CAT['その他']; }

  var ICON = {
    news: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h10M7 16h6"/></svg>',
    status: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l3-7 4 14 3-7h4"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
    saved: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
    savedOn: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
    settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/></svg>',
    reload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v5h-5"/></svg>',
    back: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 5l-7 7 7 7"/></svg>',
    share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v7h14v-7"/></svg>',
    out: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/></svg>'
  };

  // ---------- データ ----------
  function items() { return (state.snap && state.snap.items) || []; }

  function prepare(snap) {
    if (!snap || !Array.isArray(snap.items)) return snap;
    if (snap.demo) { // 見本データは「何分前」で書いてあるので、いまの時刻に合わせる
      var now = Date.now();
      snap.updated = new Date(now - 4 * 60000).toISOString();
      snap.items.forEach(function (it) { if (it.ago != null) it.t = new Date(now - it.ago * 60000).toISOString(); });
    }
    snap.items.forEach(function (it) {
      if (!Array.isArray(it.cv)) it.cv = [];
      if (it.st === 'なし') it.st = '';
      it._text = [it.h, it.ho, it.pr, (it.sm || []).join(' '), it.sv, it.sn, it.cv.join(' '), it.desc].join(' ').toLowerCase();
    });
    var by = {};
    snap.items.forEach(function (it) { (by[it.cl || it.id] = by[it.cl || it.id] || []).push(it); });
    snap.clusters = by;
    return snap;
  }

  function group(it) {
    var g = (state.snap && state.snap.clusters && state.snap.clusters[it.cl || it.id]) || [it];
    return g.slice().sort(function (a, b) { return new Date(b.t) - new Date(a.t); });
  }

  function aliasesOf(p) {
    var k = String(p).toLowerCase().trim();
    return ALIASES[k] || [k];
  }
  function matchWord(text, w) {
    if (!w) return false;
    if (isJa(w)) return text.indexOf(w) >= 0;
    var re = new RegExp('(^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9])');
    return re.test(text);
  }
  function myProducts(it) {
    if (it._mine !== undefined) return it._mine;
    var hit = [];
    settings.products.forEach(function (p) {
      if (aliasesOf(p).some(function (w) { return matchWord(it._text || '', w); })) hit.push(p);
    });
    it._mine = hit;
    return hit;
  }
  function resetMine() { items().forEach(function (it) { delete it._mine; }); }

  // 同じ話題の記事は1件にまとめて出す（いちばん大事で新しいものを代表にする）
  function reps(list) {
    var seen = {}, out = [];
    list.forEach(function (it) {
      var key = it.cl || it.id;
      if (seen[key]) return;
      seen[key] = 1;
      var g = group(it).filter(function (x) { return list.indexOf(x) >= 0; });
      out.push(pickRep(g.length ? g : [it]));
    });
    return out;
  }
  function score(it) {
    var s = 0;
    if (it.imp === '緊急') s += 100; else if (it.imp === '重要') s += 50;
    if (it.state === 'done') s += 5;
    if (isJa(it.h)) s += 2;
    if (it.d === 'title') s -= 20;
    return s;
  }
  function pickRep(g) {
    return g.slice().sort(function (a, b) { return score(b) - score(a) || new Date(b.t) - new Date(a.t); })[0];
  }
  function clusterImp(it) {
    var g = group(it);
    if (g.some(function (x) { return x.imp === '緊急'; })) return '緊急';
    if (g.some(function (x) { return x.imp === '重要'; })) return '重要';
    return '';
  }

  // 障害：束ごとに、いちばん新しい記事の状態で判断する
  function outages() {
    var seen = {}, out = [];
    items().forEach(function (it) {
      if (it.c !== '障害' || it.g !== 'outage') return;
      var key = it.cl || it.id;
      if (seen[key]) return;
      seen[key] = 1;
      var g = group(it), last = g[0];
      var age = Date.now() - new Date(last.t);
      out.push({ items: g, last: last, first: g[g.length - 1], ongoing: last.st !== '復旧' && age < 24 * 3600000, age: age });
    });
    return out;
  }
  function ongoing() { return outages().filter(function (o) { return o.ongoing; }); }

  function breaking() {
    return items().filter(function (it) { return it.imp === '緊急' && Date.now() - new Date(it.t) < 6 * 3600000; })
      .sort(function (a, b) { return new Date(b.t) - new Date(a.t); });
  }

  var TABS = [
    { id: 'top', name: 'トップ' },
    { id: 'flash', name: '速報', count: true },
    { id: 'mine', name: 'マイ製品', count: true },
    { id: 'vuln', name: '脆弱性' },
    { id: 'attack', name: '攻撃・事件' },
    { id: 'outage', name: '障害' },
    { id: 'jp', name: '国内' },
    { id: 'world', name: '海外' },
    { id: 'gov', name: '公的機関' }
  ];
  function tabFilter(id) {
    return {
      top: function () { return true; },
      flash: function (it) { return (it.imp === '緊急' || it.imp === '重要') && Date.now() - new Date(it.t) < 3 * 86400000; },
      mine: function (it) { return myProducts(it).length > 0; },
      vuln: function (it) { return it.c === '脆弱性' || it.c === '注意喚起'; },
      attack: function (it) { return it.c === '攻撃・事件'; },
      outage: function (it) { return it.c === '障害'; },
      jp: function (it) { return it.g === 'domestic'; },
      world: function (it) { return it.g === 'foreign' || it.g === 'vendor'; },
      gov: function (it) { return !!it.pub; }
    }[id] || function () { return true; };
  }
  function tabList(id) {
    var list = items().filter(tabFilter(id)).sort(function (a, b) { return new Date(b.t) - new Date(a.t); });
    return reps(list);
  }
  function newCount(id) {
    var seen = load('seen.' + id, 0) || (Date.now() - 24 * 3600000);
    return reps(items().filter(tabFilter(id)).filter(function (it) { return new Date(it.t) > seen; })).length;
  }

  // ---------- 読み込み ----------
  function jsonp(url) {
    return new Promise(function (resolve, reject) {
      var name = '__snapcb' + Date.now() + Math.floor(Math.random() * 1000);
      var s = document.createElement('script');
      var timer = setTimeout(function () { done(); reject(new Error('時間切れ')); }, 25000);
      function done() { clearTimeout(timer); delete window[name]; s.remove(); }
      window[name] = function (data) { done(); resolve(data); };
      s.onerror = function () { done(); reject(new Error('読み込めませんでした')); };
      s.src = url + (url.indexOf('?') >= 0 ? '&' : '?') + 'cb=' + name;
      document.head.appendChild(s);
    });
  }
  function getJson(params) {
    var base = settings.url.trim();
    var q = Object.keys(params).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
    var url = base + (base.indexOf('?') >= 0 ? '&' : '?') + q;
    return fetch(url, { redirect: 'follow', cache: 'no-store', credentials: 'omit' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .catch(function () { return jsonp(url); }); // 読めないときは JSONP で取り直す
  }

  function refresh(quiet) {
    if (state.loading) return Promise.resolve();
    state.loading = true; state.error = '';
    if (!quiet) render();
    var p;
    if (!settings.url || !settings.key) {
      p = fetch('demo.json', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (d) { d.demo = true; return d; });
    } else {
      p = getJson({ key: settings.key });
    }
    return p.then(function (data) {
      if (data && data.error) throw new Error(data.error);
      if (!data || !Array.isArray(data.items)) throw new Error('まだまとめができていません。GAS で「いますぐ集める」を実行してください');
      state.demo = !!data.demo;
      state.snap = prepare(data);
      state.fetchedAt = Date.now();
      if (!state.demo) { save('cache', stripForCache(data)); save('fetchedAt', state.fetchedAt); }
    }).catch(function (e) {
      state.error = e && e.message ? e.message : String(e);
    }).then(function () {
      state.loading = false;
      render();
    });
  }
  function stripForCache(d) {
    return { v: d.v, updated: d.updated, stats: d.stats, services: d.services, items: d.items.map(function (it) {
      var o = {}; Object.keys(it).forEach(function (k) { if (k[0] !== '_') o[k] = it[k]; }); return o;
    }) };
  }

  function loadBody(it) {
    if (state.body[it.id] || state.demo) return;
    state.body[it.id] = { loading: true };
    getJson({ key: settings.key, action: 'article', id: it.id }).then(function (d) {
      state.body[it.id] = d && !d.error ? d : { error: (d && d.error) || '読み込めませんでした' };
    }).catch(function (e) {
      state.body[it.id] = { error: e.message || '読み込めませんでした' };
    }).then(render);
  }

  // ---------- 保存（あとで読む） ----------
  function savedList() { return load('saved', []); }
  function isSaved(id) { return savedList().some(function (x) { return x.id === id; }); }
  function toggleSave(it) {
    var list = savedList();
    var i = list.findIndex(function (x) { return x.id === it.id; });
    if (i >= 0) { list.splice(i, 1); toast('保存から外しました'); }
    else {
      var o = {}; Object.keys(it).forEach(function (k) { if (k[0] !== '_') o[k] = it[k]; });
      list.unshift(o); toast('保存しました');
    }
    save('saved', list.slice(0, 300));
    render();
  }
  function findItem(id) {
    var it = items().find(function (x) { return x.id === id; });
    if (it) return it;
    it = savedList().find(function (x) { return x.id === id; });
    if (it) prepare({ items: [it] });
    return it;
  }

  // ---------- 部品 ----------
  function chips(it, opt) {
    opt = opt || {};
    var out = [];
    var imp = opt.cluster ? clusterImp(it) : it.imp;
    if (imp === '緊急') out.push('<span class="chip urgent">緊急</span>');
    else if (imp === '重要') out.push('<span class="chip high">重要</span>');
    if (opt.cat) out.push('<span class="chip cat" style="background:' + cat(it).color + '">' + esc(it.c || 'その他') + '</span>');
    if (it.c === '障害' && it.st) out.push('<span class="chip ' + (it.st === '復旧' ? 'rec' : 'high') + '">' + esc(it.st) + '</span>');
    myProducts(it).slice(0, 2).forEach(function (p) { out.push('<span class="chip prod">' + esc(p) + '</span>'); });
    if (it.state === 'new' && it.d !== 'title') out.push('<span class="chip wait">要約待ち</span>');
    if (it.state === 'simple') out.push('<span class="chip wait">簡易表示</span>');
    return out.join('');
  }

  function row(it) {
    var n = group(it).length;
    return '<a class="row" href="#/a/' + encodeURIComponent(it.id) + '">' +
      '<div class="sq" style="background:' + cat(it).color + '">' + esc(it.c === '障害' && it.sv ? it.sv : cat(it).sq) + '</div>' +
      '<div class="body"><h3>' + esc(it.h) + '</h3>' +
      '<div class="meta">' + chips(it, { cluster: true }) + '<span>' + esc(it.sn) + '</span><span>' + esc(ago(it.t)) + '</span>' +
      (n > 1 ? '<span>ほか' + (n - 1) + '件</span>' : '') + '</div></div></a>';
  }

  function hero(it) {
    var big = it.cv[0] || (it.c === '障害' && it.sv) || (myProducts(it)[0]) || (it.pr ? String(it.pr).split(',')[0] : '') || it.c || '';
    var lead = (it.sm && it.sm[0]) || it.desc || '';
    return '<a class="hero" href="#/a/' + encodeURIComponent(it.id) + '">' +
      '<div class="art" style="background:' + cat(it).color + '"><div class="kind">' + esc(it.c || 'ニュース') + '</div><div class="big">' + esc(big) + '</div></div>' +
      '<h2>' + esc(it.h) + '</h2>' + (lead ? '<p>' + esc(lead) + '</p>' : '') +
      '<div class="meta">' + chips(it, { cluster: true }) + '<span>' + esc(it.sn) + '</span><span>' + esc(ago(it.t)) + '</span>' +
      (group(it).length > 1 ? '<span>ほか' + (group(it).length - 1) + '件</span>' : '') + '</div></a>';
  }

  function header(title, sub) {
    return '<div class="hdr"><h1>' + esc(title) + '</h1>' +
      (sub ? '<div class="upd">' + sub + '</div>' : '') +
      '<button class="iconbtn' + (state.loading ? ' spin' : '') + '" data-act="reload" aria-label="読み込み直す">' + ICON.reload + '</button></div>';
  }
  function updatedLine() {
    if (!state.snap) return '';
    return '更新 ' + esc(hm(state.snap.updated || state.fetchedAt)) + '<br>' + (state.demo ? '見本' : esc(ago(state.snap.updated || state.fetchedAt)));
  }
  function notes() {
    var s = '';
    if (state.demo) s += '<div class="demo-note">見本のデータを表示しています。「設定」で GAS の URL と合言葉を入れると、集めたニュースに切り替わります。</div>';
    if (state.error) s += '<div class="demo-note" style="background:var(--red-bg);color:var(--red)">' + esc(state.error) + '</div>';
    return s;
  }

  // ---------- 画面 ----------
  function viewNews() {
    var on = ongoing();
    var br = breaking();
    var hidden = load('brHide', '');
    var list = tabList(state.tab);
    var h = '<div class="top">' + header('セキュリティ速報', updatedLine());
    if (on.length) {
      var names = on.map(function (o) { return o.last.sv || o.last.sn; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
      h += '<a class="band out" href="#/status"><span class="dot"></span><span class="grow"><b>いま障害 ' + on.length + '件</b>　' + esc(names.join('・')) + '</span><span>›</span></a>';
    } else if (state.snap) {
      h += '<a class="band ok" href="#/status"><span class="dot"></span><span class="grow">いま続いている障害はありません</span><span>›</span></a>';
    }
    h += '<div class="tabs" id="tabs">' + TABS.map(function (t) {
      var c = t.count && t.id !== state.tab ? newCount(t.id) : 0;
      return '<button data-tab="' + t.id + '" class="' + (t.id === state.tab ? 'on' : '') + '">' + esc(t.name) + (c ? '<span class="cnt">' + (c > 99 ? '99+' : c) + '</span>' : '') + '</button>';
    }).join('') + '</div>';
    if (br.length && hidden !== br[0].id) {
      h += '<div class="breaking"><span class="tag">速報</span><a class="grow" href="#/a/' + encodeURIComponent(br[0].id) + '">' + esc(br[0].h) + '</a>' +
        '<button data-act="brhide" aria-label="閉じる" style="color:#fff;font-size:1.1rem;padding:0 2px">×</button></div>';
    }
    h += '</div>' + notes();

    if (!state.snap) {
      return h + '<div class="empty">' + (state.loading ? '読み込んでいます…' : 'まだニュースがありません。') + '</div>';
    }
    if (state.tab === 'mine' && !settings.products.length) {
      return h + '<div class="empty">マイ製品が登録されていません。<br><a href="#/settings" style="color:var(--accent)">設定で登録する</a></div>';
    }
    if (!list.length) return h + '<div class="empty">この分類のニュースはまだありません。</div>';

    var top = null;
    if (state.tab === 'top') {
      var day = list.filter(function (it) { return Date.now() - new Date(it.t) < 24 * 3600000 && it.d !== 'title'; });
      top = (day.length ? day : list).slice().sort(function (a, b) {
        return (score(b) + myProducts(b).length * 30 + group(b).length * 5) - (score(a) + myProducts(a).length * 30 + group(a).length * 5) || new Date(b.t) - new Date(a.t);
      })[0];
    }
    if (state.tab === 'mine') {
      h += '<div class="pchips" style="margin-top:12px">' + settings.products.map(function (p) {
        var n = reps(items().filter(function (it) { return myProducts(it).indexOf(p) >= 0; })).length;
        return '<span class="pchip">' + esc(p) + ' <b>' + n + '</b></span>';
      }).join('') + '</div>';
    }
    if (top) h += hero(top);
    var rest = list.filter(function (it) { return it !== top; });
    h += rest.slice(0, state.shown).map(row).join('');
    if (rest.length > state.shown) h += '<button class="more" data-act="more">もっと見る（残り ' + (rest.length - state.shown) + '件）</button>';
    return h;
  }

  function viewArticle(id) {
    var it = findItem(id);
    var bar = '<div class="top"><div class="bar"><button class="back" data-act="back">' + ICON.back + '戻る</button><span class="sp"></span>' +
      (it ? '<button class="iconbtn aa" data-act="aa" aria-label="文字の大きさ">Aa</button>' +
        '<button class="iconbtn" data-act="share" aria-label="共有">' + ICON.share + '</button>' +
        '<button class="iconbtn" data-act="save" aria-label="保存" style="color:' + (isSaved(id) ? 'var(--accent)' : 'inherit') + '">' + (isSaved(id) ? ICON.savedOn : ICON.saved) + '</button>' : '') +
      '</div></div>';
    if (!it) return bar + '<div class="empty">この記事は見つかりませんでした。古くなって消えた可能性があります。</div>';

    var url = safeUrl(it.u);
    var h = bar + '<article class="art-page">';
    h += '<div class="chips">' + chips(it, { cat: true }) + '</div>';
    h += '<h1>' + esc(it.h) + '</h1>';
    if (it.ho && it.ho !== it.h && !isJa(it.ho)) h += '<div class="src" style="margin:-4px 0 6px">' + esc(it.ho) + '</div>';
    h += '<div class="src">' + esc(it.sn) + '・' + esc(fullTime(it.t)) + '</div>';
    h += articleBody(it);

    var pt = it.pt || {};
    if (pt.what || pt.impact || pt.cause || pt.action) {
      h += '<div class="grid2">' + [['何が起きた', pt.what], ['影響', pt.impact], ['原因・手口', pt.cause], ['対策', pt.action]].map(function (x) {
        return '<div><small>' + x[0] + '</small><b>' + esc(x[1] || '—') + '</b></div>';
      }).join('') + '</div>';
    }
    if (it.cv.length) {
      h += '<div class="chips">' + it.cv.slice(0, 12).map(function (c) {
        return /^CVE-\d{4}-\d+$/.test(c) ? '<a class="chip prod" target="_blank" rel="noopener noreferrer" href="https://nvd.nist.gov/vuln/detail/' + esc(c) + '">' + esc(c) + '</a>' : '';
      }).join('') + '</div>';
    }
    if (url) h += '<a class="btn primary" target="_blank" rel="noopener noreferrer" href="' + esc(url) + '">元の記事を読む ' + ICON.out + '</a>';

    var g = group(it).filter(function (x) { return x.id !== it.id; });
    if (it.c === '障害' && group(it).length > 1) {
      h += '<div class="sec-title">経過</div><div class="tl">' + group(it).slice().reverse().map(function (x) {
        return '<div><time>' + esc(hm(x.t)) + '</time><em>' + esc(x.st || '') + '</em><span>' + esc(x.h) + '</span></div>';
      }).join('') + '</div>';
    }
    if (g.length) {
      h += '<div class="sec-title">同じ話題の報道（' + g.length + '件）</div>' + g.slice(0, 20).map(function (x) {
        return '<a class="rel" href="#/a/' + encodeURIComponent(x.id) + '"><div>' + esc(x.h) + '</div><span>' + esc(x.sn) + '<br>' + esc(ago(x.t)) + '</span></a>';
      }).join('');
    }
    return h + '</article>';
  }

  function summaryBox(it) {
    if (it.state === 'simple') {
      return '<div class="box"><div class="bh">簡易表示<span>機械翻訳・要約は後で作られます</span></div>' +
        ((it.sm || []).length ? '<div class="text">' + esc(it.sm.join('\n')) + '</div>' : '<div class="msg">見出しだけの記事です。</div>') + '</div>';
    }
    if (!it.sm || !it.sm.length) {
      return '<div class="box"><div class="msg">要約はまだできていません。次の更新でできあがります。急ぐときは元の記事を読んでください。</div></div>';
    }
    return '<div class="box"><div class="bh">要約<span>アプリが自動で作成</span></div><ul>' +
      it.sm.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul></div>';
  }

  function articleBody(it) {
    if (it.d === 'title') {
      return '<div class="box"><div class="msg">この情報源は見出しだけを表示しています。内容は元の記事で確認してください。</div></div>';
    }
    if (it.d === 'desc') {
      return '<div class="box"><div class="bh">配信元の紹介文<span>' + esc(it.sn) + '</span></div><div class="text">' + esc(it.desc || '') + '</div></div>';
    }
    if (it.d === 'repost' || it.d === 'raw') {
      var modes = it.d === 'repost' ? [['sum', '要約'], ['ja', '日本語訳'], ['orig', '原文']] : [['sum', '要約'], ['orig', '本文']];
      var v = state.view[it.id] || 'sum';
      var h = '<div class="seg">' + modes.map(function (m) {
        return '<button data-view="' + m[0] + '" class="' + (v === m[0] ? 'on' : '') + '">' + m[1] + '</button>';
      }).join('') + '</div>';
      if (v === 'sum') h += summaryBox(it);
      else {
        var b = state.body[it.id];
        if (state.demo) b = { body: it.demoBody || '（見本データには本文がありません）', ja: it.demoJa || it.demoBody || '' };
        if (!b) { loadBody(it); b = { loading: true }; }
        if (b.loading) h += '<div class="box"><div class="msg">本文を読み込んでいます…（日本語訳は初めて開くときに少し時間がかかります）</div></div>';
        else if (b.error) h += '<div class="box"><div class="msg err">' + esc(b.error) + '</div></div>';
        else {
          var text = v === 'ja' ? (b.ja || '日本語訳を作れませんでした。原文をご覧ください。') : b.body;
          h += '<div class="box"><div class="bh">' + (v === 'ja' ? '日本語訳<span>機械翻訳</span>' : (it.d === 'raw' ? '本文<span>配信元の文章のまま</span>' : '原文')) + '</div><div class="text">' + esc(text) + '</div></div>';
        }
      }
      if (it.cr) h += '<div class="credit">' + esc(it.cr) + '</div>';
      return h;
    }
    return summaryBox(it);
  }

  function viewStatus() {
    var all = outages();
    var on = all.filter(function (o) { return o.ongoing; });
    var rec = all.filter(function (o) { return !o.ongoing && o.age < 48 * 3600000; }).slice(0, 15);
    var services = (state.snap && state.snap.services) || [];
    var h = '<div class="top">' + header('状況', updatedLine()) + '</div>' + notes() + '<div class="page">';
    h += '<h2>いま続いている障害（' + on.length + '件）</h2>';
    h += on.length ? on.map(function (o) {
      return '<a class="ocard hot" href="#/a/' + encodeURIComponent(o.last.id) + '"><div class="oh">' + esc(o.last.sv || o.last.sn) +
        '<span>' + esc(o.last.st || '発生') + '・' + esc(hm(o.first.t)) + 'から</span></div><p>' + esc(o.last.h) + '</p>' +
        (o.items.length > 1 ? '<div class="tl">' + o.items.slice(0, 4).map(function (x) {
          return '<div><time>' + esc(hm(x.t)) + '</time><em>' + esc(x.st || '') + '</em><span>' + esc(x.h) + '</span></div>';
        }).join('') + '</div>' : '') + '</a>';
    }).join('') : '<div class="msg" style="margin-bottom:8px">いま続いている障害はありません。</div>';

    h += '<h2>見張っているサービス</h2><div class="svc">' + services.map(function (s) {
      var o = on.find(function (x) { return x.last.sv === s; });
      var cls = o ? (o.last.st === '続報' ? 'warn' : 'down') : '';
      return '<div><i class="' + cls + '"></i>' + esc(s) + '</div>';
    }).join('') + '</div>';
    h += '<div class="note">赤＝障害の発生中、黄＝続報が出ている（回復に向かっている途中のことが多い）、緑＝最近の障害情報なし。各サービスの公式の稼働状況ページの内容を集めています。</div>';

    if (rec.length) {
      h += '<h2>最近復旧した障害</h2>' + rec.map(function (o) {
        return '<a class="ocard" href="#/a/' + encodeURIComponent(o.last.id) + '"><div class="oh">' + esc(o.last.sv || o.last.sn) +
          '<span style="color:var(--green)">' + (o.last.st === '復旧' ? '復旧' : '終わった可能性') + '・' + esc(ago(o.last.t)) + '</span></div><p>' + esc(o.last.h) + '</p></a>';
      }).join('');
    }

    var st = (state.snap && state.snap.stats) || {};
    var used = st.gemini || 0, limit = st.geminiLimit || 400;
    h += '<h2>アプリの状態</h2><div class="kv">' +
      '<div><span>最後に集めた時刻</span><span>' + (state.snap ? esc(fullTime(state.snap.updated)) : '—') + '</span></div>' +
      '<div><span>取れた情報源</span><span>' + (st.sourcesOk != null ? esc(st.sourcesOk) + ' / ' + esc(st.sourcesTotal) : '—') + '</span></div>' +
      '<div><span>今日の要約（Gemini の呼び出し）</span><span>' + esc(used) + ' / ' + esc(limit) + ' 回</span></div>' +
      '<div class="prog" style="display:block;padding:0"><i style="width:' + Math.min(100, Math.round(used / limit * 100)) + '%"></i></div>' +
      '<div><span>要約を待っている記事</span><span>' + esc(st.pending != null ? st.pending : '—') + ' 件</span></div>' +
      '<div><span>使っているモデル</span><span>' + esc(st.liteOut ? '代わりのモデル（Gemma）' : (st.model || '—')) + '</span></div>' +
      '<div><span>今日の GAS 実行時間</span><span>約 ' + esc(st.runtimeMin != null ? st.runtimeMin : '—') + ' 分 / 90 分</span></div>' +
      '</div><div class="note">Gemini の回数は太平洋時間の0時（日本時間の17時、夏時間の間は16時）に0へ戻ります。400回に近づくと要約を止め、代わりのモデルや簡易表示（見出しの機械翻訳）に切り替えます。</div>';
    return h + '</div>';
  }

  function viewSearch() {
    var q = state.q.trim().toLowerCase();
    var h = '<div class="top"><div class="hdr"><h1>検索</h1></div>' +
      '<div class="search">' + ICON.search.replace('<svg', '<svg width="18" height="18"') + '<input id="q" type="search" placeholder="製品名・CVE番号・会社名など" value="' + esc(state.q) + '" autocomplete="off"></div></div>';
    if (!q) {
      h += '<div class="pchips">' + settings.products.map(function (p) { return '<button class="pchip" data-q="' + esc(p) + '">' + esc(p) + '</button>'; }).join('') + '</div>';
      return h + '<div class="empty">ここ7日分の記事から探します。</div>';
    }
    var words = q.split(/\s+/).filter(Boolean);
    var res = items().filter(function (it) { return words.every(function (w) { return (it._text || '').indexOf(w) >= 0; }); })
      .sort(function (a, b) { return new Date(b.t) - new Date(a.t); });
    res = reps(res);
    h += '<div class="msg" style="margin:0 16px 4px">' + res.length + '件</div>';
    return h + (res.length ? res.slice(0, 200).map(row).join('') : '<div class="empty">見つかりませんでした。</div>');
  }

  function viewSaved() {
    var list = savedList();
    list.forEach(function (it) { if (!it._text) prepare({ items: [it] }); });
    var h = '<div class="top"><div class="hdr"><h1>保存</h1></div></div>';
    if (!list.length) return h + '<div class="empty">記事のページで右上のしおりを押すと、ここに残ります。<br>この端末の中だけに保存されます。</div>';
    return h + list.map(row).join('');
  }

  function viewSettings() {
    var h = '<div class="top"><div class="hdr"><h1>設定</h1></div></div><div class="page form">';
    h += '<h2>つなぐ先</h2>' +
      '<label for="s-url">GAS の URL（ウェブアプリの URL）</label><input id="s-url" type="url" inputmode="url" placeholder="https://script.google.com/macros/s/…/exec" value="' + esc(settings.url) + '">' +
      '<label for="s-key">合言葉</label><input id="s-key" type="password" autocomplete="off" value="' + esc(settings.key) + '">' +
      '<button class="btn primary" data-act="connect">保存して読み込む</button><div class="msg" id="s-msg"></div>' +
      '<div class="note">この2つはこの iPhone の中だけに保存され、どこにも送りません（読み込むときに GAS へ合言葉を渡すだけです）。</div>';
    h += '<h2>マイ製品</h2><div class="pchips" style="margin:0 0 8px">' + settings.products.map(function (p, i) {
      return '<span class="pchip">' + esc(p) + '<button data-del="' + i + '" aria-label="' + esc(p) + 'を外す" style="color:var(--text3)">×</button></span>';
    }).join('') + '</div>' +
      '<div style="display:flex;gap:8px"><input id="s-prod" type="text" placeholder="例：Exchange、Cisco ASA" style="flex:1"><button class="btn ghost" data-act="addprod" style="width:auto;margin:0;padding:10px 16px">追加</button></div>' +
      '<div class="note">記事の見出し・要約・製品名にこの言葉が出てくると「マイ製品」に入ります。Windows Server や FortiGate などは言いかえ（Active Directory、FortiOS など）も見ています。</div>' +
      '<button class="btn ghost" data-act="resetprod" style="margin-top:10px">最初の9つに戻す</button>';
    h += '<h2>文字の大きさ</h2><div class="opts"><button data-size="0" class="' + (settings.large ? '' : 'on') + '">標準</button><button data-size="1" class="' + (settings.large ? 'on' : '') + '">大きめ</button></div>';
    h += '<h2>この端末のデータ</h2><button class="btn ghost" data-act="clear">保存した記事以外の一時データを消す</button>' +
      '<div class="note">表示用の一時データ（前回読み込んだニュース）を消します。保存した記事・設定は残ります。</div>';
    h += '<h2>このアプリについて</h2><div class="note" style="margin-top:0">セキュリティ速報 ' + VERSION + '<br>要約はアプリが自動で作ったもので、間違いを含むことがあります。大事な判断の前には元の記事を確認してください。<br>記事の見出し・本文の著作権は各配信元にあります。</div>';
    return h + '</div>';
  }

  // ---------- 描画と操作 ----------
  // 設定リンク（…#/setup?u=GASのURL&k=合言葉）から URL と合言葉を取り出して保存する
  function applySetup(text) {
    var i = String(text || '').indexOf('#/setup?');
    if (i < 0) return false;
    var q = {};
    text.slice(i + 8).split('&').forEach(function (kv) {
      var p = kv.split('=');
      try { q[p[0]] = decodeURIComponent(p.slice(1).join('=')); } catch (e) { /* 壊れた値は無視 */ }
    });
    if (!q.u || !q.k || !/^https:\/\/script\.google(usercontent)?\.com\//.test(q.u)) return false;
    settings.url = q.u; settings.key = q.k;
    save('url', settings.url); save('key', settings.key);
    state.body = {};
    return true;
  }

  function route() {
    var m = location.hash.replace(/^#/, '');
    if (m.indexOf('/a/') === 0) return { name: 'article', id: decodeURIComponent(m.slice(3)) };
    if (m === '/status') return { name: 'status' };
    if (m === '/search') return { name: 'search' };
    if (m === '/saved') return { name: 'saved' };
    if (m === '/settings') return { name: 'settings' };
    return { name: 'news' };
  }

  var lastRoute = '';
  function render() {
    var r = route();
    var app = $('#app');
    var key = r.name + (r.id || '');
    var y = window.scrollY;
    var html = r.name === 'article' ? viewArticle(r.id) : r.name === 'status' ? viewStatus() : r.name === 'search' ? viewSearch() :
      r.name === 'saved' ? viewSaved() : r.name === 'settings' ? viewSettings() : viewNews();
    var focused = document.activeElement && document.activeElement.id;
    var caret = focused === 'q' ? document.activeElement.selectionStart : null;
    app.innerHTML = html;
    if (key !== lastRoute) { window.scrollTo(0, 0); lastRoute = key; } else window.scrollTo(0, y);
    if (focused === 'q' && $('#q')) { $('#q').focus(); try { $('#q').setSelectionRange(caret, caret); } catch (e) { /* 無視 */ } }
    var tabs = $('#tabs .on');
    if (tabs && tabs.scrollIntoView) tabs.scrollIntoView({ inline: 'center', block: 'nearest' });
    renderNav(r.name);
  }

  function renderNav(name) {
    var navs = [['news', '#/', 'ニュース', ICON.news], ['status', '#/status', '状況', ICON.status], ['search', '#/search', '検索', ICON.search],
      ['saved', '#/saved', '保存', ICON.saved], ['settings', '#/settings', '設定', ICON.settings]];
    if (name === 'article') name = 'news';
    $('#nav').innerHTML = navs.map(function (n) {
      return '<a href="' + n[1] + '" class="' + (n[0] === name ? 'on' : '') + '">' + n[3] + '<span>' + n[2] + '</span></a>';
    }).join('');
  }

  function setTab(id) {
    state.tab = id; state.shown = PAGE;
    if (id === 'flash' || id === 'mine') save('seen.' + id, Date.now());
    if (route().name !== 'news') location.hash = '#/'; else { render(); window.scrollTo(0, 0); }
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest('button, a');
    if (!t) return;
    var r = route();
    if (t.dataset.tab) return setTab(t.dataset.tab);
    if (t.dataset.view) { state.view[r.id] = t.dataset.view; return render(); }
    if (t.dataset.q) { state.q = t.dataset.q; return render(); }
    if (t.dataset.size != null) {
      settings.large = t.dataset.size === '1'; save('large', settings.large);
      document.documentElement.classList.toggle('large', settings.large); return render();
    }
    if (t.dataset.del != null) {
      settings.products.splice(+t.dataset.del, 1); save('products', settings.products); resetMine(); return render();
    }
    var act = t.dataset.act;
    if (!act) return;
    if (act === 'reload') return refresh();
    if (act === 'more') { state.shown += PAGE; return render(); }
    if (act === 'brhide') { var b = breaking()[0]; if (b) save('brHide', b.id); return render(); }
    if (act === 'back') { if (history.length > 1) history.back(); else location.hash = '#/'; return; }
    if (act === 'save') { var it = findItem(r.id); if (it) toggleSave(it); return; }
    if (act === 'aa') {
      settings.large = !settings.large; save('large', settings.large);
      document.documentElement.classList.toggle('large', settings.large); return;
    }
    if (act === 'share') {
      var s = findItem(r.id), u = s && safeUrl(s.u);
      if (!u) return;
      if (navigator.share) navigator.share({ title: s.h, url: u }).catch(function () { /* 閉じただけ */ });
      else if (navigator.clipboard) navigator.clipboard.writeText(u).then(function () { toast('元の記事のURLをコピーしました'); });
      return;
    }
    if (act === 'connect') {
      if (!applySetup($('#s-url').value.trim())) {
        settings.url = $('#s-url').value.trim();
        settings.key = $('#s-key').value.trim();
      }
      var msg = $('#s-msg');
      if (settings.url && !/^https:\/\/script\.google(usercontent)?\.com\//.test(settings.url)) {
        msg.className = 'msg err'; msg.textContent = 'GAS のウェブアプリの URL（https://script.google.com/… で始まるもの）を入れてください。'; return;
      }
      save('url', settings.url); save('key', settings.key);
      state.body = {};
      msg.className = 'msg'; msg.textContent = '読み込んでいます…';
      return refresh(true).then(function () {
        var m2 = $('#s-msg');
        if (!m2) return;
        if (state.error) { m2.className = 'msg err'; m2.textContent = '読み込めませんでした：' + state.error; }
        else { m2.className = 'msg'; m2.textContent = state.demo ? '見本のデータに戻しました。' : 'つながりました。記事 ' + items().length + ' 件を読み込みました。'; }
      });
    }
    if (act === 'addprod') {
      var v = $('#s-prod').value.trim();
      if (v && settings.products.indexOf(v) < 0) { settings.products.push(v); save('products', settings.products); resetMine(); }
      return render();
    }
    if (act === 'resetprod') { settings.products = DEFAULT_PRODUCTS.slice(); save('products', settings.products); resetMine(); return render(); }
    if (act === 'clear') {
      localStorage.removeItem(LS + 'cache'); localStorage.removeItem(LS + 'fetchedAt');
      if (window.caches) caches.keys().then(function (ks) { ks.forEach(function (k) { caches.delete(k); }); });
      toast('一時データを消しました'); return refresh(true);
    }
  });

  document.addEventListener('input', function (e) {
    if (e.target.id === 'q') { state.q = e.target.value; clearTimeout(state.qt); state.qt = setTimeout(render, 250); }
  });
  document.addEventListener('keydown', function (e) {
    if (e.target.id === 's-prod' && e.key === 'Enter') { e.preventDefault(); $('[data-act=addprod]').click(); }
  });
  function setupFromHash() {
    if (!applySetup(location.hash)) return false;
    history.replaceState(null, '', location.pathname + location.search + '#/'); // 合言葉を履歴に残さない
    toast('URL と合言葉を入れました');
    return true;
  }
  window.addEventListener('hashchange', function () {
    if (setupFromHash()) { render(); refresh(true); return; }
    render();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && Date.now() - state.fetchedAt > 10 * 60000) refresh(true);
  });

  // ---------- 起動 ----------
  if (state.snap) prepare(state.snap);
  setupFromHash();
  render();
  refresh(true);
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(function () { /* 使えない環境では何もしない */ });
  }
  window.__app = { state: state, render: render, settings: settings }; // 確認用
})();
