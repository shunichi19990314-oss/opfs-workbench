// opfs.js — storage adapter for opfs-workbench.
// Two backends behind one interface:
//   * OPFS (Origin Private File System) when available — real persistence.
//   * An in-memory Map fallback so the demo never goes blank on browsers
//     without OPFS (e.g. older Safari / Firefox private mode).
// Both expose: kind, listAll(), readFile(), writeFile(), mkdir(),
// remove(), rename(), seedIfEmpty().

import { normalizePath, dirname, basename, parentPaths } from "./fs-core.js";

function splitPath(path) {
  return normalizePath(path).split("/").filter(Boolean);
}

class OpfsBackend {
  constructor() {
    this.kind = "opfs";
    this.root = null;
  }
  async init() {
    this.root = await navigator.storage.getDirectory();
  }
  async _dirHandle(path, create = false) {
    let dir = this.root;
    for (const seg of splitPath(path)) {
      dir = await dir.getDirectoryHandle(seg, { create });
    }
    return dir;
  }
  async listAll() {
    const out = [];
    const walk = async (dir, prefix) => {
      // entries() yields [name, handle] pairs. (values() yields bare
      // handles only — destructuring those throws "not iterable".)
      for await (const [name, handle] of dir.entries()) {
        const path = prefix ? `${prefix}/${name}` : name;
        if (handle.kind === "file") out.push({ path, kind: "file" });
        else {
          out.push({ path, kind: "directory" });
          await walk(handle, path);
        }
      }
    };
    await walk(this.root, "");
    return out;
  }
  async readFile(path) {
    const dir = await this._dirHandle(dirname(path));
    const file = await dir.getFileHandle(basename(path));
    return await (await file.getFile()).text();
  }
  async writeFile(path, text) {
    const dir = await this._dirHandle(dirname(path), true);
    const file = await dir.getFileHandle(basename(path), { create: true });
    const writable = await file.createWritable();
    await writable.write(text);
    await writable.close();
  }
  async mkdir(path) {
    await this._dirHandle(path, true);
  }
  async remove(path) {
    const parent = await this._dirHandle(dirname(path));
    await parent.removeEntry(basename(path), { recursive: true });
  }
  async rename(oldPath, newPath) {
    const all = await this.listAll();
    const isDir = all.some((e) => e.path === oldPath && e.kind === "directory");
    if (isDir) {
      const files = all.filter(
        (e) => e.kind === "file" && (e.path === oldPath || e.path.startsWith(`${oldPath}/`)),
      );
      for (const f of files) {
        const content = await this.readFile(f.path);
        const dest = f.path === oldPath ? newPath : newPath + f.path.slice(oldPath.length);
        await this.writeFile(dest, content);
      }
      await this.remove(oldPath);
    } else {
      const content = await this.readFile(oldPath);
      await this.writeFile(newPath, content);
      await this.remove(oldPath);
    }
  }
  async seedIfEmpty(files) {
    const all = await this.listAll();
    if (all.length > 0) return false;
    for (const f of files) await this.writeFile(f.path, f.content);
    return true;
  }
}

class MemoryBackend {
  constructor() {
    this.kind = "memory";
    this.files = new Map(); // path -> string
    this.dirs = new Set([""]);
  }
  async init() {}
  async listAll() {
    const out = [];
    for (const d of [...this.dirs].sort()) if (d) out.push({ path: d, kind: "directory" });
    for (const p of [...this.files.keys()].sort()) out.push({ path: p, kind: "file" });
    return out;
  }
  async readFile(path) {
    const p = normalizePath(path);
    if (!this.files.has(p)) throw new Error(`file not found: ${p}`);
    return this.files.get(p);
  }
  async writeFile(path, text) {
    const p = normalizePath(path);
    for (const d of parentPaths(p)) this.dirs.add(d);
    this.files.set(p, text);
  }
  async mkdir(path) {
    const p = normalizePath(path);
    for (const d of [p, ...parentPaths(p)]) this.dirs.add(d);
  }
  async remove(path) {
    const p = normalizePath(path);
    this.files.delete(p);
    for (const f of [...this.files.keys()]) {
      if (f.startsWith(`${p}/`)) this.files.delete(f);
    }
    for (const d of [...this.dirs]) {
      if (d === p || d.startsWith(`${p}/`)) this.dirs.delete(d);
    }
  }
  async rename(oldPath, newPath) {
    const o = normalizePath(oldPath);
    const n = normalizePath(newPath);
    if (this.files.has(o)) {
      this.files.set(n, this.files.get(o));
      this.files.delete(o);
      for (const d of parentPaths(n)) this.dirs.add(d);
      return;
    }
    for (const f of [...this.files.keys()]) {
      if (f.startsWith(`${o}/`)) {
        this.files.set(n + f.slice(o.length), this.files.get(f));
        this.files.delete(f);
      }
    }
    for (const d of [...this.dirs]) {
      if (d === o || d.startsWith(`${o}/`)) {
        this.dirs.delete(d);
        this.dirs.add(d === o ? n : n + d.slice(o.length));
      }
    }
  }
  async seedIfEmpty(files) {
    if (this.files.size > 0) return false;
    for (const f of files) await this.writeFile(f.path, f.content);
    return true;
  }
}

export async function createFs() {
  if (
    typeof navigator !== "undefined" &&
    navigator.storage &&
    typeof navigator.storage.getDirectory === "function"
  ) {
    try {
      const backend = new OpfsBackend();
      await backend.init();
      return backend;
    } catch {
      // Fall through to the memory backend below.
    }
  }
  const backend = new MemoryBackend();
  await backend.init();
  return backend;
}

export const SEED_FILES = [
  {
    path: "welcome.md",
    content: [
      "# Welcome to OPFS Workbench",
      "",
      "This workspace lives **entirely in your browser** — in the Origin",
      "Private File System (OPFS). No server, no upload, no account.",
      "Close the tab and come back: your files are still here.",
      "",
      "## Try it",
      "",
      "- Create a file or folder from the sidebar",
      "- Open a file, edit it, press **Ctrl+S** to save",
      "- Search across all files with the search box",
      "- Import files from your disk, or export everything as a **.zip**",
      "- Open `examples/hello.js` and press **Run** to execute it in-page",
      "",
      "## What is OPFS?",
      "",
      "OPFS is a private, origin-scoped filesystem exposed to web apps via",
      "`navigator.storage.getDirectory()`. It is fast, persists across",
      "reloads, and is invisible to other origins. This app is a small",
      "proof that a real local-first app can be built on it alone.",
      "",
    ].join("\n"),
  },
  {
    path: "notes/todo.md",
    content: [
      "# Todo",
      "",
      "- [ ] Try editing this file and press Ctrl+S",
      "- [ ] Create a folder called `ideas`",
      "- [ ] Import a file from your computer",
      "- [ ] Export the workspace as a .zip",
      "",
    ].join("\n"),
  },
  {
    path: "examples/hello.js",
    content: [
      "// Press Run to execute this file in the page.",
      "// `log()` prints to the output panel below the editor.",
      "function fibonacci(n) {",
      "  return n < 2 ? n : fibonacci(n - 1) + fibonacci(n - 2);",
      "}",
      "",
      "log(\"fib(15) =\", fibonacci(15));",
      "log(\"Hello from OPFS Workbench!\");",
      "",
    ].join("\n"),
  },
  {
    path: "examples/data.json",
    content: JSON.stringify(
      { app: "opfs-workbench", storage: "OPFS", version: 1, features: ["editor", "search", "zip-export"] },
      null,
      2,
    ) + "\n",
  },
];
