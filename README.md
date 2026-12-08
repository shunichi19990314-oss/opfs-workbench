# OPFS Workbench

A **local-first file workbench that lives entirely in your browser** — a file manager, multi-tab code editor, full-text search and ZIP export, built on the **Origin Private File System (OPFS)**. No server, no upload, no account. Close the tab and come back: your files are still there.

**Live demo:** https://shunichi19990314-oss.github.io/opfs-workbench/

## What's new

Most "browser IDE" demos keep files in `localStorage` (5 MB, strings only, no folders) or on a server. OPFS Workbench is different:

- **Real filesystem semantics in the browser** — nested folders, rename/delete, recursive operations — through `navigator.storage.getDirectory()`, the same API VS Code for the Web and Figma use for local persistence.
- **A hand-written ZIP writer (~100 lines, zero dependencies)** — export the whole workspace as a `.zip` with correct CRC-32 checksums, generated entirely client-side. The export is verified by parsing it back before the download starts.
- **Graceful degradation by design** — if OPFS is unavailable, the app falls back to an in-memory filesystem behind the same interface and says so, instead of going blank.
- **Zero build step, zero dependencies** — plain ES modules you can read in an afternoon.

## Features

- 📁 File explorer — create/rename/delete files and folders, nested trees
- 📝 Multi-tab text editor — line numbers, Tab indentation, Ctrl+S to save, dirty indicators
- ▶ Run `.js` files in-page with captured output
- 👁 Live preview for `.md` (built-in renderer) and `.html` (sandboxed iframe)
- 🔍 Full-text search across all files, with file:line jump-to-match
- 📦 Import files from disk (including whole folders) / export everything as `.zip`
- 💾 Storage quota meter (`navigator.storage.estimate()`)
- 🌐 English UI with a 日本語 toggle

## How it works

```
index.html  — layout (sidebar / tabs / editor / preview / output)
app.js      — UI wiring, tabs, editor, search, import/export
opfs.js     — storage adapter: OPFS backend + in-memory fallback, same interface
fs-core.js  — pure logic: path helpers, CRC-32, ZIP writer/reader, tree, search
tests/      — node:test suite for fs-core.js (11 tests)
```

The storage adapter is the interesting part: `OpfsBackend` and `MemoryBackend`
implement the same methods (`listAll`, `readFile`, `writeFile`, `mkdir`,
`remove`, `rename`, `seedIfEmpty`), so the UI never knows — or cares — which
one is active. The ZIP writer uses stored (uncompressed) entries, which keeps
the implementation small while staying readable by every unzip tool.

## Usage

Open the demo, or serve locally:

```bash
npx serve .
# or
python3 -m http.server
```

On first launch a sample workspace is seeded (`welcome.md`, `notes/todo.md`,
`examples/hello.js`, `examples/data.json`). Edit a file, press Ctrl+S, reload
the page — your changes persist.

## Development

```bash
npm test   # node:test, 11 tests (path utils, CRC-32, ZIP round-trip, tree, search)
```

## Browser support

OPFS is supported in Chrome/Edge 86+, Firefox 111+, Safari 15.2+. On browsers
without OPFS the app switches to in-memory storage and shows a notice.

## License

MIT

---

## 日本語での説明

**OPFS Workbench** は、ブラウザの **Origin Private File System（OPFS）** だけで動く、ローカルファーストのファイルワークベンチです。ファイル管理・複数タブのコードエディタ・全文検索・ZIP書き出しを備え、サーバもアップロードもアカウントも不要。タブを閉じて戻ってきてもファイルは残っています。

### 何が新しいのか

- **ブラウザ内の本物のファイルシステム** — `localStorage`（容量5MB・文字列のみ・フォルダなし）ではなく、`navigator.storage.getDirectory()` によるネストしたフォルダ・リネーム・削除まで備えたファイル操作。VS Code for the Web や Figma がローカル永続化に使うのと同じ API です。
- **自作のZIPライタ（約100行・依存ゼロ）** — CRC-32 チェックサム付きの正しい `.zip` をクライアント側だけで生成。ダウンロード前にパースし直して検証します。
- **フォールバック設計** — OPFS が使えないブラウザでは同じインターフェースのメモリ内ファイルシステムに切り替わり、その旨を表示します。画面が真っ白になることはありません。
- **ビルド不要・依存ゼロ** — 素の ES モジュールのみ。

### 使い方

デモを開くか、ローカルで配信してください。初回起動時にサンプルワークスペースが作られます。ファイルを編集して Ctrl+S、リロードしても変更は残ります。

### 開発

```bash
npm test   # node:test 11件（パス操作、CRC-32、ZIP往復、ツリー構築、検索）
```
