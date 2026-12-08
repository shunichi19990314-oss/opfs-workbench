// app.js — UI for opfs-workbench. Browser only.
// Wires the OPFS/memory filesystem (opfs.js) to the editor UI and uses
// the pure helpers from fs-core.js (tree, search, ZIP export).

import {
  buildTree, searchFiles, createZip, parseZip, formatBytes,
  isTextFile, extname, basename, dirname, joinPath, normalizePath,
} from "./fs-core.js?v=2";
import { createFs, SEED_FILES } from "./opfs.js?v=2";

const I18N = {
  en: {
    newFile: "New file", newFolder: "New folder", searchPh: "Search all files…",
    import: "Import", exportZip: "Export .zip", preview: "Preview", run: "Run",
    save: "Save", rename: "Rename", del: "Delete",
    untitled: "untitled", noFileOpen: "Open a file from the sidebar to start editing.",
    saved: "Saved", unsaved: "Unsaved changes", quota: "Storage",
    memoryNotice: "OPFS is not available in this browser — using in-memory storage (files will not persist after reload).",
    opfsNotice: "Files are stored in this browser's Origin Private File System (OPFS).",
    results: (n) => `${n} result${n === 1 ? "" : "s"}`,
    exported: (n) => `Exported ${n} file${n === 1 ? "" : "s"} as .zip (verified)`,
    imported: (n) => `Imported ${n} file${n === 1 ? "" : "s"}`,
    skippedBinary: (n) => `${n} binary file${n === 1 ? "" : "s"} skipped (text files only)`,
    askName: (kind) => `Name for the new ${kind}:`,
    askRename: (name) => `Rename "${name}" to:`,
    confirmDelete: (name) => `Delete "${name}"? This cannot be undone.`,
    selectFirst: "Select a file or folder first.",
    runOutput: "Output", emptySearch: "Type to search across all files.",
    noResults: "No matches.",
    seeded: "Sample workspace created — try editing welcome.md!",
  },
  ja: {
    newFile: "新規ファイル", newFolder: "新規フォルダ", searchPh: "全ファイルを検索…",
    import: "インポート", exportZip: ".zipで書き出し", preview: "プレビュー", run: "実行",
    save: "保存", rename: "名前変更", del: "削除",
    untitled: "無題", noFileOpen: "サイドバーからファイルを開いて編集を始めましょう。",
    saved: "保存済み", unsaved: "未保存の変更あり", quota: "ストレージ",
    memoryNotice: "このブラウザではOPFSが使えないため、メモリ上の保存に切り替えています（リロードで消えます）。",
    opfsNotice: "ファイルはこのブラウザの Origin Private File System（OPFS）に保存されます。",
    results: (n) => `${n}件ヒット`,
    exported: (n) => `${n}件のファイルを .zip で書き出しました（検証済み）`,
    imported: (n) => `${n}件のファイルをインポートしました`,
    skippedBinary: (n) => `バイナリファイル${n}件をスキップしました（テキストのみ対応）`,
    askName: (kind) => `新しい${kind === "file" ? "ファイル" : "フォルダ"}の名前：`,
    askRename: (name) => `「${name}」の新しい名前：`,
    confirmDelete: (name) => `「${name}」を削除しますか？元に戻せません。`,
    selectFirst: "先にファイルかフォルダを選択してください。",
    runOutput: "出力", emptySearch: "検索語を入力すると全ファイルを検索します。",
    noResults: "一致なし。",
    seeded: "サンプルワークスペースを作成しました。welcome.md を編集してみてください！",
  },
};

const $ = (id) => document.getElementById(id);
const els = {
  tree: $("tree"), tabs: $("tabs"), editor: $("editor"), gutter: $("gutter"),
  preview: $("preview"), previewPane: $("preview-pane"), output: $("output"),
  outputPane: $("output-pane"), status: $("status"), quotaFill: $("quota-fill"),
  quotaText: $("quota-text"), searchInput: $("search-input"),
  searchResults: $("search-results"), importInput: $("import-input"),
  toast: $("toast"), editorWrap: $("editor-wrap"), emptyState: $("empty-state"),
};

let lang = localStorage.getItem("opfs-lang") || "en";
const t = (key, ...args) => {
  const v = I18N[lang][key] ?? I18N.en[key];
  return typeof v === "function" ? v(...args) : v;
};

let fs = null;
let tabs = []; // [{ path, dirty }]
let activePath = null;
let selectedPath = null;
let expanded = new Set();
let searchTimer = null;

function toast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => els.toast.classList.remove("show"), 3200);
}

function applyI18n() {
  document.documentElement.lang = lang === "ja" ? "ja" : "en";
  $("lang-btn").textContent = lang === "ja" ? "EN" : "日本語";
  $("new-file-btn").textContent = `＋ ${t("newFile")}`;
  $("new-folder-btn").textContent = `＋ ${t("newFolder")}`;
  els.searchInput.placeholder = t("searchPh");
  $("import-btn").textContent = `⬆ ${t("import")}`;
  $("export-btn").textContent = `⬇ ${t("exportZip")}`;
  $("preview-btn").textContent = t("preview");
  $("run-btn").textContent = `▶ ${t("run")}`;
  $("save-btn").textContent = t("save");
  $("rename-btn").textContent = t("rename");
  $("delete-btn").textContent = t("delete");
  $("quota-label").textContent = t("quota");
  $("output-title").textContent = t("runOutput");
  els.emptyState.textContent = t("noFileOpen");
  renderSearchPlaceholder();
  updateStatus();
}

// ------------------------------------------------------------ markdown lite
function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function renderMarkdown(src) {
  const blocks = [];
  const lines = src.split("\n");
  let html = "";
  let inCode = false;
  let codeBuf = [];
  let listBuf = [];
  const flushList = () => {
    if (listBuf.length) {
      html += `<ul>${listBuf.map((li) => `<li>${inlineMd(li)}</li>`).join("")}</ul>`;
      listBuf = [];
    }
  };
  const inlineMd = (s) =>
    escapeHtml(s)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
      .replace(/`([^`\n]+)`/g, "<code>$1</code>")
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      if (inCode) {
        html += `<pre><code>${escapeHtml(codeBuf.join("\n"))}</code></pre>`;
        codeBuf = [];
        inCode = false;
      } else {
        flushList();
        inCode = true;
      }
      continue;
    }
    if (inCode) { codeBuf.push(line); continue; }
    const m = line.match(/^(#{1,4})\s+(.*)$/);
    if (m) {
      flushList();
      html += `<h${m[1].length}>${inlineMd(m[2])}</h${m[1].length}>`;
    } else if (/^\s*[-*]\s+/.test(line)) {
      listBuf.push(line.replace(/^\s*[-*]\s+/, ""));
    } else if (line.trim() === "") {
      flushList();
    } else {
      flushList();
      html += `<p>${inlineMd(line)}</p>`;
    }
  }
  flushList();
  if (inCode) html += `<pre><code>${escapeHtml(codeBuf.join("\n"))}</code></pre>`;
  return html;
}

// ------------------------------------------------------------------ tree
async function refreshTree() {
  const entries = await fs.listAll();
  const tree = buildTree(entries);
  els.tree.innerHTML = "";
  const renderNode = (node, depth) => {
    const row = document.createElement("div");
    row.className = `tree-row ${node.kind} ${node.path === selectedPath ? "selected" : ""}`;
    row.style.paddingLeft = `${8 + depth * 14}px`;
    const isOpen = expanded.has(node.path);
    row.textContent = node.kind === "directory"
      ? `${isOpen ? "▾" : "▸"} 📁 ${node.name || "/"}` : `📄 ${node.name}`;
    row.title = node.path;
    row.addEventListener("click", () => {
      selectedPath = node.path;
      if (node.kind === "directory") {
        if (expanded.has(node.path)) expanded.delete(node.path);
        else expanded.add(node.path);
        refreshTree();
      } else {
        openFile(node.path);
        refreshTree();
      }
    });
    els.tree.appendChild(row);
    if (node.kind === "directory" && (isOpen || depth === 0)) {
      for (const c of node.children) renderNode(c, depth + 1);
    }
  };
  for (const c of tree.children) renderNode(c, 0);
  updateQuota();
}

async function updateQuota() {
  try {
    if (navigator.storage?.estimate) {
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      els.quotaText.textContent = quota
        ? `${formatBytes(usage)} / ${formatBytes(quota)}`
        : formatBytes(usage);
      els.quotaFill.style.width = quota ? `${Math.min(100, (usage / quota) * 100)}%` : "0%";
      return;
    }
  } catch { /* ignore */ }
  els.quotaText.textContent = "–";
}

// ------------------------------------------------------------------ tabs
function renderTabs() {
  els.tabs.innerHTML = "";
  for (const tab of tabs) {
    const el = document.createElement("button");
    el.className = `tab ${tab.path === activePath ? "active" : ""}`;
    el.innerHTML = `<span>${escapeHtml(basename(tab.path))}${tab.dirty ? " ●" : ""}</span><span class="tab-close" title="Close">×</span>`;
    el.addEventListener("click", (e) => {
      if (e.target.classList.contains("tab-close")) closeTab(tab.path);
      else openFile(tab.path);
    });
    els.tabs.appendChild(el);
  }
  const hasActive = tabs.some((tb) => tb.path === activePath);
  els.editorWrap.style.display = hasActive ? "" : "none";
  els.emptyState.style.display = hasActive ? "none" : "";
  els.previewPane.style.display = hasActive && els.previewPane.dataset.open === "1" ? "" : "none";
  els.outputPane.style.display = hasActive && els.outputPane.dataset.open === "1" ? "" : "none";
}

async function openFile(path) {
  const existing = tabs.find((tb) => tb.path === path);
  if (!existing) tabs.push({ path, dirty: false });
  activePath = path;
  selectedPath = path;
  try {
    els.editor.value = await fs.readFile(path);
  } catch (e) {
    toast(String(e.message || e));
    return;
  }
  const tab = tabs.find((tb) => tb.path === path);
  tab.dirty = false;
  updateGutter();
  renderTabs();
  renderPreview();
  updateStatus();
}

function closeTab(path) {
  tabs = tabs.filter((tb) => tb.path !== path);
  if (activePath === path) {
    activePath = tabs.length ? tabs[tabs.length - 1].path : null;
    if (activePath) openFile(activePath);
    else { els.editor.value = ""; renderTabs(); updateStatus(); }
  } else renderTabs();
}

async function saveActive() {
  const tab = tabs.find((tb) => tb.path === activePath);
  if (!tab) return;
  try {
    await fs.writeFile(tab.path, els.editor.value);
    tab.dirty = false;
    renderTabs();
    updateStatus();
    toast(t("saved"));
    updateQuota();
  } catch (e) {
    toast(String(e.message || e));
  }
}

function updateGutter() {
  const lines = els.editor.value.split("\n").length;
  els.gutter.textContent = Array.from({ length: lines }, (_, i) => i + 1).join("\n");
}

function updateStatus() {
  const tab = tabs.find((tb) => tb.path === activePath);
  if (!tab) {
    els.status.textContent = fs
      ? (fs.kind === "opfs" ? t("opfsNotice") : t("memoryNotice"))
      : "";
    return;
  }
  const size = new TextEncoder().encode(els.editor.value).length;
  els.status.textContent =
    `${tab.path} · ${formatBytes(size)} · ${tab.dirty ? t("unsaved") : t("saved")} · ${fs.kind === "opfs" ? "OPFS" : "memory"}`;
}

function renderPreview() {
  if (els.previewPane.dataset.open !== "1" || !activePath) return;
  if (extname(activePath) === "md") {
    els.preview.innerHTML = renderMarkdown(els.editor.value);
  } else if (extname(activePath) === "html") {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.srcdoc = els.editor.value;
    frame.style.cssText = "width:100%;height:100%;border:0;background:#fff";
    els.preview.innerHTML = "";
    els.preview.appendChild(frame);
  } else {
    els.preview.innerHTML = `<p class="muted">Preview is available for .md and .html files.</p>`;
  }
}

// ---------------------------------------------------------------- search
function renderSearchPlaceholder() {
  if (!els.searchInput.value.trim()) {
    els.searchResults.innerHTML = `<div class="muted">${escapeHtml(t("emptySearch"))}</div>`;
  }
}

async function runSearch() {
  const q = els.searchInput.value.trim();
  if (!q) { renderSearchPlaceholder(); return; }
  const entries = await fs.listAll();
  const files = [];
  for (const e of entries) {
    if (e.kind === "file" && isTextFile(e.path)) {
      try {
        const content = await fs.readFile(e.path);
        if (content.length <= 1_000_000) files.push({ path: e.path, content });
      } catch { /* skip unreadable */ }
    }
  }
  const hits = searchFiles(files, q).slice(0, 50);
  if (!hits.length) {
    els.searchResults.innerHTML = `<div class="muted">${escapeHtml(t("noResults"))}</div>`;
    return;
  }
  els.searchResults.innerHTML =
    `<div class="muted">${escapeHtml(t("results", hits.length))}</div>` +
    hits.map((h, i) =>
      `<button class="search-hit" data-i="${i}"><strong>${escapeHtml(h.path)}:${h.line}</strong><br>${escapeHtml(h.text)}</button>`,
    ).join("");
  els.searchResults.querySelectorAll(".search-hit").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const hit = hits[Number(btn.dataset.i)];
      await openFile(hit.path);
      const lines = els.editor.value.split("\n");
      let pos = 0;
      for (let i = 0; i < hit.line - 1; i++) pos += lines[i].length + 1;
      els.editor.focus();
      els.editor.setSelectionRange(pos, pos + lines[hit.line - 1].length);
    });
  });
}

// ------------------------------------------------------------- import/export
async function importFiles(fileList) {
  let imported = 0;
  let skipped = 0;
  for (const file of fileList) {
    const rel = normalizePath(file.webkitRelativePath || file.name);
    if (!isTextFile(rel)) { skipped++; continue; }
    try {
      await fs.writeFile(rel, await file.text());
      imported++;
    } catch { skipped++; }
  }
  await refreshTree();
  if (imported) toast(t("imported", imported));
  if (skipped) toast(t("skippedBinary", skipped));
}

async function exportZip() {
  const entries = await fs.listAll();
  const files = [];
  for (const e of entries) {
    if (e.kind === "file") {
      try { files.push({ path: e.path, data: await fs.readFile(e.path) }); } catch { /* skip */ }
    }
  }
  const zip = createZip(files);
  parseZip(zip); // verify: throws on corruption
  const blob = new Blob([zip], { type: "application/zip" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "opfs-workbench-export.zip";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  toast(t("exported", files.length));
}

// ------------------------------------------------------------------ events
function bindEvents() {
  els.editor.addEventListener("input", () => {
    const tab = tabs.find((tb) => tb.path === activePath);
    if (tab && !tab.dirty) { tab.dirty = true; renderTabs(); }
    updateGutter();
    updateStatus();
    renderPreview();
  });
  els.editor.addEventListener("scroll", () => {
    els.gutter.scrollTop = els.editor.scrollTop;
  });
  els.editor.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); saveActive(); }
    if (e.key === "Tab") {
      e.preventDefault();
      const { selectionStart: s, selectionEnd: en } = els.editor;
      els.editor.setRangeText("  ", s, en, "end");
      els.editor.dispatchEvent(new Event("input"));
    }
  });
  $("save-btn").addEventListener("click", saveActive);
  $("preview-btn").addEventListener("click", () => {
    els.previewPane.dataset.open = els.previewPane.dataset.open === "1" ? "0" : "1";
    renderTabs();
    renderPreview();
  });
  $("run-btn").addEventListener("click", () => {
    if (!activePath) return;
    els.outputPane.dataset.open = "1";
    renderTabs();
    const lines = [];
    const log = (...args) => lines.push(args.map((a) =>
      typeof a === "string" ? a : JSON.stringify(a)).join(" "));
    try {
      new Function("log", els.editor.value)(log); // eslint-disable-line no-new-func
      els.output.textContent = lines.join("\n") || "(no output)";
    } catch (e) {
      els.output.textContent = `Error: ${e.message}`;
    }
  });
  $("lang-btn").addEventListener("click", () => {
    lang = lang === "ja" ? "en" : "ja";
    localStorage.setItem("opfs-lang", lang);
    applyI18n();
    renderTabs();
    renderPreview();
  });
  $("new-file-btn").addEventListener("click", async () => {
    const base = selectedPath && (await fs.listAll()).some(
      (e) => e.path === selectedPath && e.kind === "directory") ? selectedPath : dirname(selectedPath || "");
    const name = prompt(t("askName", "file"));
    if (!name) return;
    const path = joinPath(base, name.trim());
    try {
      await fs.writeFile(path, "");
      expanded.add(dirname(path));
      await refreshTree();
      await openFile(path);
    } catch (e) { toast(String(e.message || e)); }
  });
  $("new-folder-btn").addEventListener("click", async () => {
    const base = selectedPath && (await fs.listAll()).some(
      (e) => e.path === selectedPath && e.kind === "directory") ? selectedPath : dirname(selectedPath || "");
    const name = prompt(t("askName", "folder"));
    if (!name) return;
    try {
      await fs.mkdir(joinPath(base, name.trim()));
      expanded.add(joinPath(base, name.trim()));
      await refreshTree();
    } catch (e) { toast(String(e.message || e)); }
  });
  $("rename-btn").addEventListener("click", async () => {
    if (!selectedPath) { toast(t("selectFirst")); return; }
    const name = prompt(t("askRename", selectedPath));
    if (!name) return;
    try {
      await fs.rename(selectedPath, joinPath(dirname(selectedPath), name.trim()));
      selectedPath = joinPath(dirname(selectedPath), name.trim());
      await refreshTree();
    } catch (e) { toast(String(e.message || e)); }
  });
  $("delete-btn").addEventListener("click", async () => {
    if (!selectedPath) { toast(t("selectFirst")); return; }
    if (!confirm(t("confirmDelete", selectedPath))) return;
    try {
      await fs.remove(selectedPath);
      closeTab(selectedPath);
      selectedPath = null;
      await refreshTree();
    } catch (e) { toast(String(e.message || e)); }
  });
  $("import-btn").addEventListener("click", () => els.importInput.click());
  els.importInput.addEventListener("change", () => {
    if (els.importInput.files.length) importFiles([...els.importInput.files]);
    els.importInput.value = "";
  });
  $("export-btn").addEventListener("click", exportZip);
  els.searchInput.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 200);
  });
  window.addEventListener("beforeunload", (e) => {
    if (tabs.some((tb) => tb.dirty)) e.preventDefault();
  });
}

// ------------------------------------------------------------------- boot
async function boot() {
  bindEvents();
  applyI18n();
  fs = await createFs();
  const seeded = await fs.seedIfEmpty(SEED_FILES);
  await refreshTree();
  updateStatus();
  if (seeded) toast(t("seeded"));
  await openFile("welcome.md");
}

boot().catch((e) => {
  els.emptyState.textContent = `Failed to start: ${e.message}`;
  els.emptyState.style.display = "";
});
