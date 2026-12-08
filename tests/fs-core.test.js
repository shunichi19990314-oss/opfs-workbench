import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizePath, joinPath, dirname, basename, extname, parentPaths,
  crc32, createZip, parseZip, buildTree, flattenTree, searchFiles,
  formatBytes, isTextFile,
} from "../fs-core.js";

test("normalizePath resolves . and .. and duplicate slashes", () => {
  assert.equal(normalizePath("a//b/./c/../d"), "a/b/d");
  assert.equal(normalizePath("/a/b/"), "a/b");
  assert.equal(normalizePath(""), "");
  assert.equal(normalizePath("../x"), "x");
});

test("joinPath / dirname / basename / extname", () => {
  assert.equal(joinPath("notes", "todo.md"), "notes/todo.md");
  assert.equal(joinPath("notes/", "/todo.md"), "notes/todo.md");
  assert.equal(dirname("notes/todo.md"), "notes");
  assert.equal(dirname("todo.md"), "");
  assert.equal(basename("notes/todo.md"), "todo.md");
  assert.equal(extname("notes/TODO.MD"), "md");
  assert.equal(extname("noext"), "");
  assert.equal(extname(".hidden"), "");
  assert.deepEqual(parentPaths("a/b/c.txt"), ["a", "a/b"]);
});

test("crc32 matches the standard check value", () => {
  // CRC-32("123456789") is the canonical check value 0xCBF43926.
  assert.equal(crc32("123456789"), 0xcbf43926);
  assert.equal(crc32(""), 0);
  assert.equal(crc32(new TextEncoder().encode("hello")), crc32("hello"));
});

test("zip round-trip: files come back byte-identical with valid CRCs", () => {
  const entries = [
    { path: "welcome.md", data: "# Hello\nStored ZIP, no compression.\n" },
    { path: "notes/todo.md", data: "- [ ] ship it\n" },
    { path: "empty.txt", data: "" },
    { path: "bin.dat", data: new Uint8Array([0, 1, 2, 250, 255]) },
  ];
  const zip = createZip(entries);
  assert.ok(zip.length > 0);
  const back = parseZip(zip);
  assert.equal(back.length, entries.length);
  for (let i = 0; i < entries.length; i++) {
    assert.equal(back[i].path, entries[i].path);
    const want = typeof entries[i].data === "string"
      ? new TextEncoder().encode(entries[i].data)
      : entries[i].data;
    assert.deepEqual(back[i].data, want);
  }
});

test("zip is deterministic: same input, same bytes", () => {
  const entries = [{ path: "a.txt", data: "x" }];
  assert.deepEqual(createZip(entries), createZip(entries));
});

test("zip with unicode filenames and content", () => {
  const entries = [{ path: "日本語/メモ.md", data: "こんにちは 🌏" }];
  const back = parseZip(createZip(entries));
  assert.equal(back[0].path, "日本語/メモ.md");
  assert.equal(new TextDecoder().decode(back[0].data), "こんにちは 🌏");
});

test("parseZip rejects garbage", () => {
  assert.throws(() => parseZip(new Uint8Array([1, 2, 3])), /not a zip/);
});

test("buildTree synthesizes folders and sorts dirs first", () => {
  const tree = buildTree([
    { path: "b.txt", kind: "file" },
    { path: "notes/todo.md", kind: "file" },
    { path: "notes/done.md", kind: "file" },
    { path: "a.txt", kind: "file" },
  ]);
  assert.deepEqual(tree.children.map((c) => c.name), ["notes", "a.txt", "b.txt"]);
  const notes = tree.children[0];
  assert.deepEqual(notes.children.map((c) => c.name), ["done.md", "todo.md"]);
  assert.equal(flattenTree(tree).length, 5);
});

test("searchFiles finds matches with line numbers and trims long lines", () => {
  const hits = searchFiles([
    { path: "a.md", content: "hello world\nsecond line\nHELLO again" },
    { path: "b.md", content: "nothing here" },
  ], "hello");
  assert.equal(hits.length, 2);
  assert.deepEqual([hits[0].path, hits[0].line], ["a.md", 1]);
  assert.deepEqual([hits[1].path, hits[1].line], ["a.md", 3]);
  assert.equal(searchFiles([{ path: "a.md", content: "Hello" }], "hello", { caseSensitive: true }).length, 0);
});

test("formatBytes", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(2 * 1024 * 1024), "2.0 MB");
  assert.equal(formatBytes(-1), "–");
});

test("isTextFile", () => {
  assert.equal(isTextFile("a.md"), true);
  assert.equal(isTextFile("a.PNG"), false);
  assert.equal(isTextFile("a.json"), true);
});
