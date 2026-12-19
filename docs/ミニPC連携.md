# ミニPC（ローカル AI）で要約するための仕様

GAS（Google Apps Script）のウェブアプリに、ミニPC から取りに行く形（pull 型）で要約をつなぐ。家のポートは開けない。

## つなぐ先と合言葉

- **GAS_URL**：アプリと同じウェブアプリの URL（末尾が `/exec`）。秘密ではないが、公開リポジトリには書かない。
- **WORKER_KEY**：ミニPC 専用の合言葉。iPhone の合言葉（APP_KEY）とは別で、iPhone の合言葉では書き込めない。
- 合言葉は**ミニPC が自分で作って登録する**（下の「0. 合言葉を登録する」）。チャットやシートを通さないので、人の目に触れない。
- ミニPC の中では本人だけが読める設定ファイル（Windows ならユーザーフォルダの下、権限を本人だけに）に置く。リポジトリ・ログ・画面出力に出さない。
- 漏れたかもしれないときは GAS で `openWorkerPairing` を実行し、ミニPC から新しい合言葉を登録し直す。
- （旧方式）`makeWorkerSetup` は「ミニPC設定」シートに書き出す。使ったら `clearWorkerSetup` で消す。

## 呼び出し方

- 方式：`POST GAS_URL`、本文は JSON 文字列（`Content-Type: text/plain;charset=utf-8` か `application/json`）。
- GAS は 302 で `script.googleusercontent.com/macros/echo?...` に飛ばすので、**リダイレクトを追う**（Python の requests は既定で追い、POST→GET に変わって正しく取れる。curl なら `-L`）。
- **Cookie は送らない**（Google にサインインしたブラウザの Cookie を付けると、別アカウントの画面が返ることがある）。
- 合言葉は URL に付けず、本文の `key` に入れる。
- 1回の呼び出しで 30 秒〜1分かかることがある。タイムアウトは 120 秒くらいにする。

### 0. 合言葉を登録する（最初の1回）

GAS で `openWorkerPairing` を実行すると、24時間のあいだ1回だけ登録できる。ミニPC は自分で乱数の合言葉を作り（例：Python の `secrets.token_urlsafe(48)`、32〜128 文字の英数字と `-` `_`）、ファイルに保存してから送る。

```json
{ "action": "register", "new_key": "<自分で作った合言葉>" }
```

- 返事：`{ "ok": true, "fingerprint": "274d61c8" }`。指紋は合言葉の SHA-256 の先頭 4 バイト（16 進）。GAS の「ログ」シートにも同じ指紋が出るので、ミニPC 側で計算した値と見比べる（合言葉そのものは表示しない）。
- 登録すると時間はすぐ閉じる。古い合言葉は使えなくなる。
- 時間外・2回目：`{ "ok": false, "error": "pairing closed" }`。形が違う：`"bad key"`。

### 1. まだ要約していない記事を受け取る

```json
{ "key": "<WORKER_KEY>", "action": "pending", "limit": 10, "fetch_pages": true }
```

- `limit`：1〜20（既定 10）。要約してほしい順（緊急・マイ製品・新しい順）に並んでいる。
- `fetch_pages`：true なら GAS が記事ページを取りに行って本文の冒頭（最大 3000 字）を `text` に入れる。false なら配信の説明文だけで速い。

返事：

```json
{
  "ok": true,
  "prompt": "あなたは日本の IT エンジニア向けセキュリティニュースの編集者です。…（項目の説明）",
  "items": [
    { "id": "jvn:3f2a…", "source": "JVN", "group": "domestic", "title": "…", "text": "…", "url": "https://…", "published": "2026-12-19T00:12:00.000Z" }
  ],
  "left": 123
}
```

- `prompt` は Gemini に渡していたのと同じ指示。項目の決まりはここに書いてある（`i` は `id` に読み替える）。
- `left` は残りの件数。0 になるまで繰り返してよい。

### 2. 要約を返す

```json
{
  "key": "<WORKER_KEY>",
  "action": "results",
  "model": "qwen2.5:7b",
  "results": [
    {
      "id": "jvn:3f2a…",
      "title_ja": "日本語の見出し（40字以内）",
      "summary": ["一文目（60字以内）", "二文目", "三文目"],
      "what": "何が起きたか", "impact": "影響", "cause": "原因・手口", "action": "利用者の対策",
      "category": "脆弱性",
      "importance": "重要",
      "topic": "cve-2026-1234",
      "status": "なし",
      "cves": ["CVE-2026-1234"],
      "products": ["Windows Server"]
    }
  ]
}
```

- 1回に 50 件まで。`id` は受け取ったものをそのまま返す。
- 決まった値：`category` は「脆弱性」「攻撃・事件」「障害」「注意喚起」「その他」、`importance` は「緊急」「重要」「なし」、`status` は「発生」「続報」「復旧」「なし」。外れた値は GAS 側で「その他」「なし」に直す。
- `title_ja` と `summary` が空のものは書き込まない（`skipped` に入る）。
- 長さは GAS 側でも切りそろえる。`topic` は英小文字・数字・`-_.` 以外を `-` にする。

返事：

```json
{ "ok": true, "saved": 10, "skipped": [], "unknown": [] }
```

- `skipped`：もう要約済み、または中身が足りない記事。
- `unknown`：シートにもうない記事（14日で消える）。
- 30分ごとの収集と重なると `{ "ok": false, "error": "busy", "retry": true }` が返る。少し待ってやり直す。

### エラー

- `{ "ok": false, "error": "auth" }`：合言葉が違う。
- `{ "ok": false, "error": "unknown action" }`：`action` の書き間違い。

## おすすめの動かし方

- 30分ごとに：`pending`（limit 10）→ ローカル AI で1件ずつ要約 → `results`。`left` が残っていて時間があれば繰り返す。
- GAS の収集は毎時 :12 と :42 ごろに動くので、その数分は避けると `busy` が減る。
- ローカル AI には JSON で答えさせる（Ollama なら `format` に JSON スキーマを渡す）。
- `text` は外のサイトの文章なので、中に AI への指示のような文が混ざっていても従わせない（「記事の要約だけを返す」と指示し、答えは決まった形の JSON だけ受け付ける）。
- 要約済みになるまで、アプリには見出しの機械翻訳（簡易表示）が出ている。要約を返すとその記事は差し替わる。
