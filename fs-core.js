// fs-core.js — pure, dependency-free logic for opfs-workbench.
// No browser APIs here, so every function is unit-testable in Node.
// Covers: POSIX-style path helpers, CRC-32, a stored (no-compression)
// ZIP writer + reader, file-tree building and full-text search helpers.

export function normalizePath(path) {
  if (typeof path !== "string") return "";
  const parts = [];
  for (const seg of path.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join("/");
}

export function joinPath(...parts) {
  return normalizePath(parts.filter(Boolean).join("/"));
}

export function dirname(path) {
  const p = normalizePath(path);
  const i = p.lastIndexOf("/");
  return i === -1 ? "" : p.slice(0, i);
}

export function basename(path) {
  const p = normalizePath(path);
  const i = p.lastIndexOf("/");
  return i === -1 ? p : p.slice(i + 1);
}

export function extname(path) {
  const base = basename(path);
  const i = base.lastIndexOf(".");
  return i <= 0 ? "" : base.slice(i + 1).toLowerCase();
}

export function parentPaths(path) {
  const p = normalizePath(path);
  const out = [];
  let cur = "";
  for (const seg of p.split("/").slice(0, -1)) {
    cur = cur ? `${cur}/${seg}` : seg;
    out.push(cur);
  }
  return out;
}

// ---------------------------------------------------------------- CRC-32
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ------------------------------------------------------------- ZIP writer
// Stored entries only (method 0): no compression, no external dependency,
// readable by every unzip tool. Timestamps are fixed to the DOS epoch
// (1980-01-01) so output is deterministic and diff-friendly.
function dosDateTime() {
  return { time: 0, date: 0x21 }; // 1980-01-01 00:00:00
}

export function createZip(entries) {
  // entries: [{ path: "a/b.txt", data: string | Uint8Array }]
  const chunks = [];
  const central = [];
  let offset = 0;
  const { time, date } = dosDateTime();
  const enc = new TextEncoder();

  for (const entry of entries) {
    const name = enc.encode(normalizePath(entry.path));
    const data =
      typeof entry.data === "string" ? enc.encode(entry.data) : entry.data;
    const crc = crc32(data);
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 0x0800, true); // UTF-8 filename flag
    header.setUint16(8, 0, true); // stored
    header.setUint16(10, time, true);
    header.setUint16(12, date, true);
    header.setUint32(14, crc, true);
    header.setUint32(18, data.length, true);
    header.setUint32(22, data.length, true);
    header.setUint16(26, name.length, true);
    header.setUint16(28, 0, true);
    chunks.push(new Uint8Array(header.buffer), name, data);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, time, true);
    cd.setUint16(14, date, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, data.length, true);
    cd.setUint32(24, data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint16(30, 0, true);
    cd.setUint16(32, 0, true);
    cd.setUint16(34, 0, true);
    cd.setUint16(36, 0, true);
    cd.setUint32(38, 0, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + data.length;
  }

  const cdStart = offset;
  let cdSize = 0;
  for (const c of central) cdSize += c.length;
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(4, 0, true);
  eocd.setUint16(6, 0, true);
  eocd.setUint16(8, entries.length, true);
  eocd.setUint16(10, entries.length, true);
  eocd.setUint32(12, cdSize, true);
  eocd.setUint32(16, cdStart, true);
  eocd.setUint16(20, 0, true);

  const total = offset + cdSize + 22;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of [...chunks, ...central, new Uint8Array(eocd.buffer)]) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

// Minimal stored-ZIP reader used by the tests (and by the app's
// "verify export" step): returns [{ path, data: Uint8Array }].
export function parseZip(bytes) {
  if (bytes.length < 22) throw new Error("not a zip file (too short)");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder();
  if (view.getUint32(bytes.length - 22, true) !== 0x06054b50) {
    throw new Error("not a zip file (bad end-of-central-directory)");
  }
  const count = view.getUint16(bytes.length - 12, true);
  const cdOffset = view.getUint32(bytes.length - 6, true);
  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error("bad central directory");
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    const lh = localOffset;
    if (view.getUint32(lh, true) !== 0x04034b50) throw new Error("bad local header");
    const lhNameLen = view.getUint16(lh + 26, true);
    const lhExtraLen = view.getUint16(lh + 28, true);
    const size = view.getUint32(lh + 18, true);
    const crc = view.getUint32(lh + 14, true);
    const dataStart = lh + 30 + lhNameLen + lhExtraLen;
    const data = bytes.subarray(dataStart, dataStart + size);
    if (crc32(data) !== crc) throw new Error(`CRC mismatch for ${name}`);
    entries.push({ path: name, data: new Uint8Array(data) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

// ------------------------------------------------------------ file tree
// Build a nested tree from a flat list of { path, kind } entries.
// Directories are synthesized from file paths when missing.
export function buildTree(entries) {
  const root = { name: "", path: "", kind: "directory", children: [] };
  const dirs = new Map([["", root]]);
  const ensureDir = (path) => {
    if (dirs.has(path)) return dirs.get(path);
    const parent = ensureDir(dirname(path));
    const node = { name: basename(path), path, kind: "directory", children: [] };
    parent.children.push(node);
    dirs.set(path, node);
    return node;
  };
  for (const e of entries) {
    if (e.kind === "directory") ensureDir(e.path);
  }
  for (const e of entries) {
    if (e.kind !== "file") continue;
    const parent = ensureDir(dirname(e.path));
    parent.children.push({ name: basename(e.path), path: e.path, kind: "file", children: null });
  }
  const sortNode = (node) => {
    node.children.sort(
      (a, b) =>
        (a.kind === b.kind ? 0 : a.kind === "directory" ? -1 : 1) ||
        a.name.localeCompare(b.name),
    );
    for (const c of node.children) if (c.kind === "directory") sortNode(c);
  };
  sortNode(root);
  return root;
}

export function flattenTree(node, out = []) {
  for (const c of node.children || []) {
    out.push(c);
    if (c.kind === "directory") flattenTree(c, out);
  }
  return out;
}

// -------------------------------------------------------------- search
// Returns [{ path, line, text }] matches for `query` inside file contents.
export function searchFiles(files, query, { caseSensitive = false } = {}) {
  const q = caseSensitive ? query : query.toLowerCase();
  const hits = [];
  for (const { path, content } of files) {
    const lines = content.split("\n");
    lines.forEach((line, i) => {
      const hay = caseSensitive ? line : line.toLowerCase();
      if (hay.includes(q)) hits.push({ path, line: i + 1, text: line.trim().slice(0, 200) });
    });
  }
  return hits;
}

export function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return "–";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[u]}`;
}

export const TEXT_EXTENSIONS = new Set([
  "txt", "md", "js", "mjs", "ts", "json", "html", "css", "xml", "csv",
  "yml", "yaml", "toml", "ini", "log", "svg",
]);

export function isTextFile(path) {
  return TEXT_EXTENSIONS.has(extname(path));
}
