/**
 * セキュリティニュース 情報源の一覧
 *
 * group : domestic=国内 / foreign=海外 / vendor=ベンダー / outage=障害
 * pub   : true なら「公的機関」タブにも出す
 * disp  : summary=要約＋リンク / repost=転載可（要約・日本語訳・原文）/ raw=本文を無改変で出す
 *         desc=配信元の説明文そのまま / title=見出しとリンクだけ
 * page  : 記事ページを取りに行って本文冒頭を要約に使うか（false なら配信の説明文だけ）
 * every : 何分おきに取りに行くか（省略は30分）
 * inc / exc : 見出し（＋説明文）に対する絞り込み（正規表現）。urlInc は URL に対する絞り込み
 * urgent: true ならこの情報源の記事は必ず「緊急」
 * current: true なら「いま出ている項目＝発生中、消えたら解消」の配信
 * credit: 転載するときに出す出典・ライセンスの表記
 */

var KW_SEC = 'サイバー|不正アクセス|ランサム|情報漏|漏えい|漏洩|流出|個人情報|脆弱性|マルウェア|ウイルス|フィッシング|詐欺|なりすまし|乗っ取り|攻撃|障害|不具合|停止|ダウン|つながりにくい|通信|システム|セキュリティ|ハッキング|サポート終了|DDoS|ゼロデイ';

var SOURCES = [
  // ===== 国内 =====
  { id: 'jvn', name: 'JVN', url: 'https://jvn.jp/rss/jvn.rdf', group: 'domestic', pub: true },
  { id: 'jpcert', name: 'JPCERT/CC', url: 'https://www.jpcert.or.jp/rss/jpcert-all.rdf', group: 'domestic', pub: true },
  { id: 'jpcert_eyes', name: 'JPCERT/CC Eyes', url: 'https://blogs.jpcert.or.jp/ja/atom.xml', group: 'domestic', pub: true, every: 120 },
  { id: 'ipa_alert', name: 'IPA 重要なセキュリティ情報', url: 'https://www.ipa.go.jp/security/alert-rss.rdf', group: 'domestic', pub: true,
    disp: 'repost', credit: '出典：IPA（独立行政法人情報処理推進機構）。要約と翻訳はアプリが作成' },
  { id: 'ipa_news', name: 'IPA ニュース', url: 'https://www.ipa.go.jp/about/newsonly-rss.rdf', group: 'domestic', pub: true, every: 120,
    disp: 'repost', exc: '試験|資格|合格|ITパスポート|セミナー|イベント', credit: '出典：IPA（独立行政法人情報処理推進機構）' },
  { id: 'ipa_press', name: 'IPA プレスリリース', url: 'https://www.ipa.go.jp/about/press-rss.rdf', group: 'domestic', pub: true, every: 120,
    disp: 'repost', inc: KW_SEC, credit: '出典：IPA（独立行政法人情報処理推進機構）' },
  { id: 'soumu', name: '総務省', url: 'https://www.soumu.go.jp/news.rdf', group: 'domestic', pub: true, every: 60,
    disp: 'repost', inc: '事故|障害|サイバー|不正|漏えい|セキュリティ|行政指導', credit: '出典：総務省ウェブサイト（公共データ利用規約 第1.0版）を加工して作成' },
  { id: 'fsa', name: '金融庁', url: 'https://www.fsa.go.jp/fsaNewsListAll_rss2.xml', group: 'domestic', pub: true, every: 60,
    disp: 'repost', inc: '不正|詐欺|注意喚起|サイバー|セキュリティ|障害|処分|業務改善', credit: '出典：金融庁ウェブサイト（公共データ利用規約 第1.0版）を加工して作成' },
  { id: 'nicter', name: 'NICTER Blog', url: 'https://blog.nicter.jp/index.xml', group: 'domestic', every: 180 },
  { id: 'secnext', name: 'Security NEXT', url: 'https://www.security-next.com/feed', group: 'domestic' },
  { id: 'piyolog', name: 'piyolog', url: 'https://piyolog.hatenadiary.jp/rss', group: 'domestic', page: false },
  { id: 'cybersec_com', name: 'サイバーセキュリティ.com', url: 'https://cybersecurity-jp.com/feed', group: 'domestic',
    disp: 'raw', credit: '出典：サイバーセキュリティ.com（運営会社の利用条件に基づき本文を無改変で掲載）' },
  { id: 'rocketboys', name: 'セキュリティ対策Lab', url: 'https://rocket-boys.co.jp/feed/', group: 'domestic' },
  { id: 'itm_news', name: 'ITmedia NEWS', url: 'https://rss.itmedia.co.jp/rss/2.0/news_security.xml', group: 'domestic', disp: 'desc' },
  { id: 'itm_ait', name: '@IT', url: 'https://rss.itmedia.co.jp/rss/2.0/ait_security.xml', group: 'domestic', disp: 'desc', exc: '^PR[：:]' },
  { id: 'itm_ep', name: 'ITmedia エンタープライズ', url: 'https://rss.itmedia.co.jp/rss/2.0/ep_snews.xml', group: 'domestic', disp: 'desc', exc: '^PR[：:]' },
  { id: 'itm_tt', name: 'TechTarget ジャパン', url: 'https://rss.itmedia.co.jp/rss/2.0/tt_security.xml', group: 'domestic', disp: 'desc', exc: '^PR[：:]' },
  { id: 'itm_mobile', name: 'ITmedia Mobile', url: 'https://rss.itmedia.co.jp/rss/2.0/mobile.xml', group: 'domestic', disp: 'desc', inc: KW_SEC, exc: '^PR[：:]' },
  { id: 'itm_ai', name: 'ITmedia AI＋', url: 'https://rss.itmedia.co.jp/rss/2.0/aiplus.xml', group: 'domestic', disp: 'desc', inc: KW_SEC, exc: '^PR[：:]' },
  { id: 'iwatch', name: 'INTERNET Watch', url: 'https://internet.watch.impress.co.jp/data/rss/1.0/iw/feed.rdf', group: 'domestic', inc: KW_SEC },
  { id: 'forest', name: '窓の杜', url: 'https://forest.watch.impress.co.jp/data/rss/1.0/wf/feed.rdf', group: 'domestic', inc: '脆弱性|セキュリティ' },
  { id: 'ktai', name: 'ケータイWatch', url: 'https://k-tai.watch.impress.co.jp/data/rss/1.0/ktw/feed.rdf', group: 'domestic', inc: '障害|事故|つながりにくい|不正|詐欺|流出|セキュリティ' },
  { id: 'scan', name: 'ScanNetSecurity', url: 'https://scan.netsecurity.ne.jp/rss20/index.rdf', group: 'domestic' },
  { id: 'publickey', name: 'Publickey', url: 'https://www.publickey1.jp/atom.xml', group: 'domestic', inc: '障害|脆弱性|セキュリティ|侵害|攻撃|停止|ダウン|サポート終了' },
  { id: 'lac', name: 'LAC WATCH', url: 'https://www.lac.co.jp/lacwatch/feed.xml', group: 'domestic', urlInc: '/alert/' },
  { id: 'flatt', name: 'GMO Flatt Security Blog', url: 'https://blog.flatt.tech/feed', group: 'domestic', every: 180 },
  { id: 'nhk', name: 'NHK', urls: [0, 1, 2, 3, 4, 5, 6].map(function (n) { return 'https://news.web.nhk/n-data/conf/na/rss/cat' + n + '.xml'; }),
    group: 'domestic', page: false,
    inc: 'サイバー|不正アクセス|ランサム|情報漏|漏えい|流出|個人情報|システム障害|通信障害|障害が発生|つながりにくい|詐欺|フィッシング|ハッキング|DDoS' },
  { id: 'tdnet', name: 'TDnet 適時開示', url: 'https://webapi.yanoshin.jp/webapi/tdnet/list/recent.rss', group: 'domestic', disp: 'title', every: 90, cat: '攻撃・事件',
    inc: '不正アクセス|ランサム|サイバー|システム障害|情報漏|個人情報|ウイルス|マルウェア' },

  // ===== 海外の公的機関 =====
  { id: 'cisa_kev', name: 'CISA KEV', kind: 'kev', url: 'https://raw.githubusercontent.com/cisagov/kev-data/main/known_exploited_vulnerabilities.json',
    group: 'foreign', pub: true, urgent: true, every: 60, disp: 'repost', page: false,
    credit: '出典：CISA Known Exploited Vulnerabilities Catalog（CC0）。日本語訳と要約はアプリが作成' },
  { id: 'cisa', name: 'CISA', url: 'https://www.cisa.gov/cybersecurity-advisories/all.xml', group: 'foreign', pub: true, urlExc: '/ics-advisories/',
    disp: 'repost', credit: '出典：CISA（米サイバーセキュリティ・社会基盤安全保障庁、TLP:CLEAR）。日本語訳と要約はアプリが作成' },
  { id: 'ic3_psa', name: 'FBI IC3 注意喚起', url: 'https://www.ic3.gov/PSA/RSS', group: 'foreign', pub: true, every: 120, disp: 'repost',
    credit: '出典：FBI IC3（米国政府の著作物）。日本語訳と要約はアプリが作成' },
  { id: 'ic3_csa', name: 'FBI IC3 業界向け', url: 'https://www.ic3.gov/CSA/RSS', group: 'foreign', pub: true, every: 120, disp: 'repost',
    credit: '出典：FBI IC3（米国政府の著作物）。日本語訳と要約はアプリが作成' },
  { id: 'certeu', name: 'CERT-EU', url: 'https://cert.europa.eu/publications/security-advisories-rss', group: 'foreign', pub: true, every: 60, disp: 'repost',
    credit: '出典：CERT-EU（CC BY 4.0）。アプリが日本語に翻訳・要約' },
  { id: 'certfr', name: '仏 CERT-FR', url: 'https://cert.cyber.gouv.fr/feed/', group: 'foreign', pub: true, every: 60, disp: 'repost',
    credit: '出典：CERT-FR（Licence Ouverte 2.0）。アプリが日本語に翻訳・要約' },
  { id: 'cccs', name: '加 CCCS', url: 'https://www.cyber.gc.ca/api/cccs/rss/v1/get?feed=alerts_advisories&lang=en', group: 'foreign', pub: true, every: 60 },
  { id: 'certbund', name: '独 CERT-Bund', url: 'https://wid.cert-bund.de/content/public/securityAdvisory/rss', group: 'foreign', pub: true, every: 60, page: false,
    inc: 'kritisch|hoch|critical|high', exc: 'Update' },
  { id: 'ncscnl', name: '蘭 NCSC-NL', url: 'https://advisories.ncsc.nl/rss/advisories', group: 'foreign', pub: true, every: 60, page: false, inc: 'H/H|H/M|M/H' },
  { id: 'hkcert', name: '香港 HKCERT', url: 'https://www.hkcert.org/getrss/en/securitybulletin', group: 'foreign', pub: true, every: 120 },
  { id: 'acsc', name: '豪 ACSC', url: 'https://www.cyber.gov.au/acsc/view-all-content/alerts/rss', group: 'foreign', pub: true, every: 120 },
  { id: 'certcc', name: 'CERT/CC 脆弱性ノート', url: 'https://www.kb.cert.org/vulfeed/', group: 'foreign', pub: true, every: 120 },
  { id: 'europol', name: 'Europol', url: 'https://www.europol.europa.eu/cms/api/rss/news', group: 'foreign', pub: true, every: 180, inc: 'cyber|ransomware|hack|phishing|fraud|botnet|malware|takedown|dark web' },

  // ===== 海外のニュース・研究 =====
  { id: 'bleeping', name: 'BleepingComputer', url: 'https://www.bleepingcomputer.com/feed/', group: 'foreign', exc: 'Sponsored|Deals' },
  { id: 'thn', name: 'The Hacker News', url: 'https://feeds.feedburner.com/TheHackersNews?format=xml', group: 'foreign', exc: 'Webinar|\\[Webinar\\]' },
  { id: 'secweek', name: 'SecurityWeek', url: 'https://www.securityweek.com/feed/', group: 'foreign', exc: 'Webinar|Raises|Series [A-D]|Funding|In Other News' },
  { id: 'record', name: 'The Record', url: 'https://therecord.media/feed', group: 'foreign' },
  { id: 'cyberscoop', name: 'CyberScoop', url: 'https://www.cyberscoop.com/feed', group: 'foreign' },
  { id: 'infosecmag', name: 'Infosecurity Magazine', url: 'https://www.infosecurity-magazine.com/rss/news/', group: 'foreign' },
  { id: 'secaffairs', name: 'Security Affairs', url: 'https://securityaffairs.com/feed', group: 'foreign' },
  { id: 'techcrunch', name: 'TechCrunch', url: 'https://techcrunch.com/category/security/feed/', group: 'foreign' },
  { id: 'databreaches', name: 'DataBreaches.net', url: 'https://databreaches.net/feed/', group: 'foreign', every: 60 },
  { id: 'risky', name: 'Risky Bulletin', url: 'https://risky.biz/feeds/risky-business-news/', group: 'foreign', every: 180 },
  { id: 'kagi', name: 'Kagi News', url: 'https://news.kagi.com/cybersecurity.xml', group: 'foreign', every: 60, page: false },
  { id: 'unit42', name: 'Unit 42', url: 'https://unit42.paloaltonetworks.com/feed', group: 'foreign', every: 180 },
  { id: 'talos', name: 'Cisco Talos', url: 'https://blog.talosintelligence.com/rss/', group: 'foreign', every: 180 },
  { id: 'msblog', name: 'Microsoft Security Blog', url: 'https://www.microsoft.com/security/blog/feed', group: 'foreign', every: 180 },
  { id: 'gti', name: 'Google Threat Intelligence', url: 'https://feeds.feedburner.com/threatintelligence/pvexyqv7v0v', group: 'foreign', every: 180 },
  { id: 'rapid7', name: 'Rapid7', url: 'https://www.rapid7.com/rss.xml', group: 'foreign', every: 180 },
  { id: 'huntress', name: 'Huntress', url: 'https://www.huntress.com/blog/rss.xml', group: 'foreign', every: 180 },
  { id: 'ransomlook', name: 'RansomLook', url: 'https://www.ransomlook.io/rss.xml', group: 'foreign', every: 60, page: false, disp: 'repost',
    inc: '[Jj]apan|\\.jp\\b|日本', credit: '出典：RansomLook（CC BY 4.0）' },
  { id: 'hibp', name: 'Have I Been Pwned', url: 'https://feeds.feedburner.com/HaveIBeenPwnedLatestBreaches', group: 'foreign', every: 120, page: false,
    disp: 'repost', credit: '出典：Have I Been Pwned（CC BY 4.0）' },

  // ===== ベンダー =====
  { id: 'msrc', name: 'Microsoft MSRC', url: 'https://api.msrc.microsoft.com/update-guide/rss', group: 'vendor', page: false, exc: 'Chromium' },
  { id: 'winmsg', name: 'Windows message center（非公式）', url: 'https://yumetodo.github.io/unofficial-windows-message-center-rss/feed/atom10.xml', group: 'vendor', every: 60 },
  { id: 'fortinet', name: 'Fortinet PSIRT', url: 'https://filestore.fortinet.com/fortiguard/rss/ir.xml', group: 'vendor', every: 60 },
  { id: 'cisco', name: 'Cisco PSIRT', url: 'https://sec.cloudapps.cisco.com/security/center/psirtrss20/CiscoSecurityAdvisory.xml', group: 'vendor', every: 60 },
  { id: 'paloalto', name: 'Palo Alto Networks', url: 'https://security.paloaltonetworks.com/rss.xml', group: 'vendor', every: 60 },
  { id: 'aws_bul', name: 'AWS Security Bulletins', url: 'https://aws.amazon.com/security/security-bulletins/rss/feed/', group: 'vendor', every: 60 },
  { id: 'zabbix', name: 'Zabbix', url: 'https://assets.zabbix.com/files/zabbix_security_advisories.rss', group: 'vendor', every: 360 },
  { id: 'gcve', name: 'VMware（GCVE 速報）', url: 'https://docs.cloud.google.com/feeds/google-cloud-vmware-engine-security-bulletins.xml', group: 'vendor', every: 180 },
  { id: 'veeam', name: 'Veeam', url: 'https://www.veeam.com/services/open/kb/rss-feed', group: 'vendor', every: 180, inc: 'Vulnerab|CVE' },
  { id: 'sonicwall', name: 'SonicWall', url: 'https://psirtapi.global.sonicwall.com/api/v1/feed/rss.xml', group: 'vendor', every: 180 },
  { id: 'oracle', name: 'Oracle', url: 'https://www.oracle.com/ocom/groups/public/@otn/documents/webcontent/rss-otn-sec.xml', group: 'vendor', every: 360 },
  { id: 'jenkins', name: 'Jenkins', url: 'https://www.jenkins.io/security/advisories/rss.xml', group: 'vendor', every: 360 },
  { id: 'gitlab', name: 'GitLab', url: 'https://docs.gitlab.com/releases/patch-releases.xml', group: 'vendor', every: 360 },
  { id: 'synology', name: 'Synology', url: 'https://www.synology.com/api/rssfeed/security/en-au', group: 'vendor', every: 360 },
  { id: 'qnap', name: 'QNAP', url: 'https://www.qnap.com/la/security-advisory/feed', group: 'vendor', every: 360 },
  { id: 'ubuntu', name: 'Ubuntu', url: 'https://ubuntu.com/security/notices/rss.xml', group: 'vendor', page: false },
  { id: 'redhat', name: 'Red Hat', url: 'https://security.access.redhat.com/data/meta/v1/rhsa.rss', group: 'vendor', every: 60, page: false, inc: 'Critical|Important',
    disp: 'repost', credit: '出典：Red Hat Security Data（CC BY 4.0）' },

  // ===== 障害 =====
  { id: 'aws_health', name: 'AWS', service: 'AWS', url: 'https://status.aws.amazon.com/rss/all.rss', group: 'outage', page: false },
  { id: 'azure', name: 'Azure', service: 'Azure', url: 'https://rssfeed.azure.status.microsoft/en-us/status/feed/', group: 'outage', page: false, current: true },
  { id: 'm365', name: 'Microsoft 365', service: 'Microsoft 365', url: 'https://status.cloud.microsoft/api/feed/mac', group: 'outage', page: false, current: true },
  { id: 'gcp', name: 'Google Cloud', service: 'Google Cloud', url: 'https://status.cloud.google.com/en/feed.atom', group: 'outage', page: false },
  { id: 'gws', name: 'Google Workspace', service: 'Workspace', url: 'https://www.google.com/appsstatus/dashboard/en/feed.atom', group: 'outage', page: false },
  { id: 'cloudflare', name: 'Cloudflare', service: 'Cloudflare', url: 'https://www.cloudflarestatus.com/api/v3/incidents.rss', group: 'outage', page: false,
    exc: 'Maintenance|Scheduled|Re-routed|rerouted' },
  { id: 'github', name: 'GitHub', service: 'GitHub', url: 'https://www.githubstatus.com/history.rss', group: 'outage', page: false },
  { id: 'box', name: 'Box', service: 'Box', url: 'https://status.box.com/history.rss', group: 'outage', page: false },
  { id: 'slack', name: 'Slack', service: 'Slack', url: 'https://slack-status.com/feed/rss', group: 'outage', page: false },
  { id: 'docomo', name: 'NTTドコモ', service: 'ドコモ', url: 'https://www.docomo.ne.jp/info/rss/network.rdf', group: 'outage', page: false },
  { id: 'cybozu', name: 'サイボウズ', service: 'サイボウズ', url: 'https://cs.cybozu.co.jp/information/rss.xml', group: 'outage', page: false, inc: '障害|復旧|緊急' },
  { id: 'backlog', name: 'Backlog', service: 'Backlog', url: 'https://nulab.statuspal.io/history.rss?lang=ja', group: 'outage', page: false },
  { id: 'line', name: 'LINE API', service: 'LINE', url: 'https://api.line-status.info/history.rss', group: 'outage', page: false },
  { id: 'claude', name: 'Claude', service: 'Claude', url: 'https://status.claude.com/history.rss', group: 'outage', page: false },
  { id: 'openai', name: 'OpenAI', service: 'OpenAI', url: 'https://status.openai.com/feed.rss', group: 'outage', page: false },
  { id: 'webex', name: 'Webex', service: 'Webex', url: 'https://status.webex.com/history.rss', group: 'outage', page: false, exc: 'Maintenance' },
  { id: 'zscaler', name: 'Zscaler', service: 'Zscaler', url: 'https://trust.zscaler.com/rss-feed', group: 'outage', page: false, inc: 'Recent incident' },
  { id: 'discord', name: 'Discord', service: 'Discord', url: 'https://discordstatus.com/history.rss', group: 'outage', page: false },
  { id: 'twilio', name: 'Twilio', service: 'Twilio', url: 'https://status.twilio.com/history.rss', group: 'outage', page: false },
  { id: 'stripe', name: 'Stripe', service: 'Stripe', url: 'https://www.stripestatus.com/history.rss', group: 'outage', page: false, exc: 'Scheduled|Maintenance' }
];

/** 状況の画面で色を出す「見張っているサービス」の並び */
var WATCHED_SERVICES = ['AWS', 'Azure', 'Google Cloud', 'Microsoft 365', 'Workspace', 'Box', 'Slack', 'GitHub', 'Cloudflare', 'Stripe', 'ドコモ', 'サイボウズ', 'Backlog', 'LINE', 'Claude', 'OpenAI', 'Webex', 'Zscaler', 'Discord', 'Twilio'];

/** マイ製品の初期値（スクリプトプロパティ MY_PRODUCTS で上書きできる。要約の優先順に使う） */
var DEFAULT_PRODUCTS = ['Windows Server', 'Microsoft 365', 'AWS', 'Azure', 'FortiGate', 'FortiOS', 'Fortinet', 'SEPM', 'Symantec', 'Zabbix', 'Box', 'VMware', 'ESXi', 'vCenter', 'Exchange'];
