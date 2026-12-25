import { describe, expect, it } from "vitest";
import { sortNotes } from "@/lib/notes";
import { filterNotes, normalizeForSearch, parseSearchQuery } from "@/lib/notes-search";
import { devNote, errorNote, learnNote } from "./notes-helpers";

const notes = sortNotes([
  errorNote({ id: "e-module", title: "モジュールが見つからない", errorText: "Error: Cannot find module './Foo'", fix: "" }),
  errorNote({ id: "e-type", title: "型エラー", errorText: "TS2322: Type 'string' is not assignable" }),
  devNote({ id: "d-search", title: "検索を作る", done: "Module 分割を決めた", remaining: "ＡＮＤ検索" }),
  learnNote({ id: "l-react", title: "React", body: "useSyncExternalStore の getSnapshot" }),
]);
const ids = (type: Parameters<typeof filterNotes>[1], query: string) => filterNotes(notes, type, query).map((n) => n.id);

describe("NT04: 検索", () => {
  it("言葉の一部で全項目（タイトル・本文・任意項目・日付）を探す", () => {
    expect(ids("all", "見つから")).toEqual(["e-module"]);
    expect(ids("all", "getSnap")).toEqual(["l-react"]);
    expect(ids("all", "AND検索")).toEqual(["d-search"]);
    expect(ids("all", "2026-11-22")).toEqual(["l-react"]);
  });

  it("大文字小文字・全角半角を区別しない", () => {
    expect(ids("all", "MODULE").sort()).toEqual(["d-search", "e-module"]);
    expect(ids("all", "ｍｏｄｕｌｅ").sort()).toEqual(["d-search", "e-module"]);
    expect(ids("all", "ts２３２２")).toEqual(["e-type"]);
    expect(ids("all", "ﾓｼﾞｭｰﾙ")).toEqual(["e-module"]);
  });

  it("空白区切り（全角空白を含む）は AND", () => {
    expect(ids("all", "module cannot")).toEqual(["e-module"]);
    expect(ids("all", "module　分割")).toEqual(["d-search"]);
    expect(ids("all", "module react")).toEqual([]);
  });

  it("検索語が項目をまたいで一致しない", () => {
    // タイトル末尾「React」と本文先頭「use」をつなげた語
    expect(ids("all", "reactuse")).toEqual([]);
  });

  it("空・空白だけの検索はすべて表示し、並びは変えない", () => {
    expect(ids("all", "")).toEqual(notes.map((n) => n.id));
    expect(ids("all", " 　 ")).toEqual(notes.map((n) => n.id));
  });

  it("検索語の正規化", () => {
    expect(parseSearchQuery("  Ａｂ　cd  ")).toEqual(["ab", "cd"]);
    expect(normalizeForSearch("ＡＢＣ１２３")).toBe("abc123");
  });
});

describe("NT03: 種類の絞り込みと検索の併用", () => {
  it("種類だけで絞り込む", () => {
    expect(ids("error", "")).toEqual(["e-module", "e-type"]);
    expect(ids("learn", "")).toEqual(["l-react"]);
  });

  it("両方に合うものだけ", () => {
    expect(ids("error", "module")).toEqual(["e-module"]);
    expect(ids("dev", "module")).toEqual(["d-search"]);
    expect(ids("learn", "module")).toEqual([]);
  });
});
