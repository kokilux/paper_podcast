# PaperCast — 論文を日本語ポッドキャストに

論文の PDF をドロップするだけで、AI が背景・手法・結果をやさしく解説する**日本語のポッドキャスト音声**を生成する Web アプリです。

- **PDF はブラウザ内で解析**（サーバーに送信しない）
- **BYOK 方式**：API キーはブラウザにのみ保存（サーバー・DB に蓄積しない）
- **キーなしでも体験可能**：サンプル論文＋簡易台本＋端末の読み上げで最後まで動く
- 生成したエピソードは **IndexedDB** に保存され、履歴から再生・ダウンロードできる

---

## 1. 使い方

### ① 起動

```bash
npm install        # postinstall で PDF解析用アセットを public/pdfjs/ に配置
npm run dev        # http://localhost:3000
```

### ② 論文を読み込む

トップ画面に PDF をドロップ（または「サンプル論文で試す」）。

テキスト抽出可能な PDF に対応しています（最大 60MB / 400 ページ）。
スキャン画像のみの PDF は非対応です（テキストが抽出できない旨のエラーを表示します）。

### ③ 生成する

形式（対話 / 一人語り）と長さ（ショート / スタンダード / ディープ）を選び、「ポッドキャストを生成」。

- **AI モード**：設定画面で API キーを入力すると、AI が日本語台本を書き、TTS が音声を合成します
- **簡易モード**：キー未設定でも、論文の見出し・文から台本を組み立て、端末の読み上げ（Web Speech API）で再生できます

### ④ API キーの設定（AI モード）

右上の「設定」から、プロバイダーごとにキーを入力します。

| プロバイダー | 台本生成 | 音声合成 | 備考 |
| --- | --- | --- | --- |
| **Google Gemini** | Gemini 系モデル | Gemini TTS | **1 キーで完結**。無料枠あり |
| **OpenAI** | GPT 系モデル | OpenAI Speech | 高品質な英語 TTS。日本語も可 |
| **カスタム** | OpenAI 互換 `/chat/completions` | OpenAI 互換 `/audio/speech` | Ollama / vLLM / ゲートウェイ等 |

- 既定モデル名は **画面から編集可能**です（モデルは頻繁に更新されるため）。
- 「接続をテスト」ボタンで、サンプル台本を 1 回生成して疎通確認できます。
- 「この端末に API キーを保存する」をオフにすると、ページを閉じた時点でキーが破棄されます。

---

## 2. アーキテクチャ

```
ブラウザ（Next.js クライアント）
 ├─ PDF 抽出：pdfjs-dist（ワーカー + 日本語 cMap + 標準フォント + wasm）
 │    └─ 論文テキストを抽出・正規化（サーバーへは送らない）
 ├─ 設定：localStorage
 ├─ 履歴・音声：IndexedDB（idb）
 ├─ 再生：生成した WAV を <audio> で再生 / 簡易モードは Web Speech API
 └─ fetch
      ├─ POST /api/script  ── LLM（Gemini / OpenAI / OpenAI互換）→ JSON 台本
      └─ POST /api/speech  ── TTS（Gemini TTS / OpenAI Speech）→ WAV（サーバーで結合）

Next.js Route Handlers（Node.js ランタイム）
 ├─ 入力バリデーション（zod）
 ├─ プロバイダー別のリクエスト組み立て・エラー整形
 ├─ 台本 JSON の抽出・正規化（コードフェンスや前後ゴミを復元）
 └─ WAV の結合（無音 0.35 秒を挟む。サンプルレート差は簡易リサンプリング）
```

### API

| エンドポイント | 役割 |
| --- | --- |
| `POST /api/script` | 論文テキスト → 日本語台本 JSON（title / summary / highlights / keywords / turns） |
| `POST /api/speech` | 台本の発話 → 音声（WAV）。1 リクエスト最大 60 セグメント |
| `GET /api/health` | ヘルスチェック（外部接続なし） |

API キーはリクエストごとにクライアントから渡され、**サーバーには保存しません**。

---

## 3. 技術選定の理由

| 領域 | 採用技術 | 理由 |
| --- | --- | --- |
| フレームワーク | Next.js 16（App Router）+ React 19 + TypeScript | Vercel へそのままデプロイ可能。Route Handler で API キーをブラウザに露出せずプロバイダー呼び出しを中継できる |
| スタイル | Tailwind CSS 4 | 依存が少なく、ビルド時に外部フォント取得へ依存しない構成にできる |
| PDF 抽出 | `pdfjs-dist` 6.x（ブラウザ実行） | **論文をサーバーに送らない**。日本語 PDF に必要な Adobe cMap・標準フォント・wasm を同梱できる。ワーカーで UI をブロックしない |
| テキスト処理 | 自前の純粋関数（`src/lib/text.ts`） | ハイフネーション結合、参考文献の切り詰め、ページ番号除去、読み上げ用整形など論文特化の前処理 |
| 台本生成 | OpenAI 互換 `/chat/completions` に統一 | Gemini（OpenAI 互換エンドポイント）・OpenAI・任意のゲートウェイを 1 実装で扱える |
| 音声合成 | Gemini TTS（`generateContent`） / OpenAI Speech（`/audio/speech`） | サーバー側で WAV に正規化し、クリップ間の無音込みで 1 本に結合して返す |
| 音声再生・保存 | Web Audio 要素 + IndexedDB（`idb`） | 音声 Blob をそのまま履歴保存・ダウンロードできる。外部ストレージ不要 |
| スキーマ検証 | `zod` 4 | API 境界と AI 出力の両方を検証 |
| テスト | Vitest 5 | テキスト処理・WAV・プロバイダー呼び出し・PDF 抽出（日本語含む）を単体テスト |

### 設計上の工夫

- **フォールバック連鎖**：AI 台本生成が失敗しても、理由を表示したうえで簡易台本に切り替えて生成を完了できます。
- **音声の分割と結合**：長い台本は 1800 文字・10 セグメント単位に分割して送信し、WAV をブラウザ／サーバーで 1 本に結合します。
- **JSON 抽出の堅牢化**：コードフェンス・前置き・末尾ゴミがあっても台本 JSON を復元します。
- **読み上げテキストの整形**：Markdown 記号・URL・箇条書き記号を落としてから TTS に渡します。
- **プライバシー**：PDF 本文はブラウザ外に出ません（AI 利用時のみ、選択したプロバイダーへ台本生成用に送信）。

---

## 4. ディレクトリ構成

```
src/
├─ app/
│  ├─ page.tsx                # メイン画面
│  ├─ layout.tsx / globals.css
│  └─ api/
│     ├─ script/route.ts      # 台本生成 API
│     ├─ speech/route.ts      # 音声合成 API
│     └─ health/route.ts
├─ components/                # UI コンポーネント（入力・設定・プレイヤー・履歴など）
├─ hooks/use-podcast.ts       # 画面の状態遷移・生成フロー
└─ lib/
   ├─ types.ts / defaults.ts  # 型・プロバイダー既定値
   ├─ text.ts / audio.ts      # テキスト整形・WAV 処理
   ├─ pdf-extract.ts          # ブラウザ内 PDF 抽出
   ├─ demo-script.ts / sample.ts # キー不要の簡易台本・サンプル論文
   ├─ api-client.ts           # API 呼び出し・音声結合
   ├─ storage.ts              # localStorage / IndexedDB
   └─ server/                 # prompts / llm / tts / schema
scripts/copy-pdf-worker.mjs   # pdfjs アセットを public/pdfjs/ へ配置
```

---

## 5. 開発コマンド

```bash
npm run dev        # 開発サーバー（0.0.0.0:3000）
npm run build      # 本番ビルド
npm run start      # 本番サーバー
npm run typecheck  # 型チェック
npm test           # 単体テスト（Vitest）
```

### テスト範囲

- テキスト正規化・タイトル推定・文分割・読み上げ整形
- WAV のエンコード/パース/結合/リサンプリング/base64
- プロンプトの JSON 抽出・切り詰め・台本正規化
- プロバイダー呼び出し（Gemini TTS / OpenAI Speech / OpenAI 互換チャット）のモック検証
- ブラウザ室内 PDF 抽出（英語 2 ページ・日本語 CID フォント・スキャン PDF のエラー）

---

## 6. デプロイ

Vercel へそのままデプロイできます（環境変数は不要）。

```bash
npx vercel
```

- `/api/script`・`/api/speech` は Node.js ランタイム・最大 60 秒で設定しています。
- `public/pdfjs/` は `npm install` の postinstall で生成されるため、リポジトリには含めません（`.gitignore` 済み）。

---

## 7. 今後の拡張候補

- **クラウド保存と共有**：Supabase（DB + Storage）でエピソードを同期・共有する
- **RSS フィード / ポッドキャスト配信**：生成した音声を Podcast として配信する
- **論文 URL 入力**：arXiv / DOI から PDF を取得（CORS とレート制限に配慮）
- **話者の声色・テンポのプリセット**：番組らしい演出の追加
- **多言語対応**：日本語以外の解説言語の選択
- **OCR**：スキャン画像のみの PDF 対応（ブラウザ OCR またはサーバー OCR）

---

## 8. トラブルシューティング

| 症状 | 対処 |
| --- | --- |
| 「テキストをほとんど抽出できませんでした」 | スキャン画像のみの PDF です。テキスト埋め込みのある PDF を利用してください |
| PDF 読み込み時にエラー | ファイル名・拡張子が `.pdf` か、サイズ 60MB 以下・400 ページ以下かを確認してください |
| 台本生成で認証エラー | 設定画面の API キーとプロバイダーを確認し、「接続をテスト」で疎通確認してください |
| 音声合成でエラー | モデル名が TTS 対応か確認してください（例: Gemini は `gemini-3.8-flash-tts`、OpenAI は `gpt-4o-mini-tts` / `tts-1`） |
| 音声ファイルが作られない | 簡易モードでは端末の読み上げのみです。音声ファイルには API キーが必要です |
| 履歴が保存されない | ブラウザの IndexedDB が利用可能か（プライベートモード等でないか）確認してください |
