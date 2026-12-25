import { describe, expect, it } from "vitest";
import { sortNotes } from "@/lib/notes";
import {
  bigrams,
  buildErrorIndex,
  diceCoefficient,
  errorSimilarity,
  findSimilarErrors,
  normalizeErrorText,
  selectKeyLines,
} from "@/lib/similar-errors";
import { devNote, errorNote } from "./notes-helpers";

const MODULE_ERROR = "Error: Cannot find module './Foo'\n    at Object.<anonymous> (src/app/page.tsx:12:3)";

describe("正規化", () => {
  it("キーワードを含む行を先頭から3行。なければ先頭3行。空行は除く", () => {
    const text = "\n  at a\nTypeError: x\n\nat b\nBuild failed\nnpm ERR! code 1\nエラーが出ました\n";
    expect(selectKeyLines(text)).toEqual(["TypeError: x", "Build failed", "npm ERR! code 1"]);
    expect(selectKeyLines("one\n\ntwo\nthree\nfour")).toEqual(["one", "two", "three"]);
    expect(selectKeyLines("保存できません\n読み込みに失敗")).toEqual(["保存できません", "読み込みに失敗"]);
  });

  it("NFKC・小文字にし、URL・パス・ファイル名・数字・記号を除き、空白を1個にまとめる", () => {
    expect(normalizeErrorText(MODULE_ERROR)).toBe("error cannot find module");
    expect(normalizeErrorText("GET https://example.com/api?id=1 404 Not Found")).toBe("get not found");
    expect(normalizeErrorText("ＴＳ２３２２： Ｔｙｐｅ　'string'")).toBe("ts type string");
    expect(normalizeErrorText("Failed at page.tsx:10:5 and C:\\work\\app.js")).toBe("failed at and");
    expect(normalizeErrorText("エラー：保存できませんでした（コード 500）")).toBe("エラー 保存できませんでした コード");
  });

  it("先頭300文字（コードポイント）だけを使う", () => {
    expect(Array.from(normalizeErrorText("error " + "あ".repeat(400))).length).toBe(300);
  });

  it("2文字の集合と Dice 係数", () => {
    expect([...bigrams("abca")]).toEqual(["ab", "bc", "ca"]);
    expect(diceCoefficient(new Set(["ab", "bc"]), new Set(["bc", "cd"]))).toBe(0.5);
  });
});

describe("NT07: 似たエラーの自動表示", () => {
  const past = sortNotes([
    errorNote({ id: "m1", errorText: MODULE_ERROR, fix: "import のパスを直した", date: "2026-11-20" }),
    errorNote({ id: "t1", errorText: "TypeError: Cannot read properties of undefined (reading 'map')", fix: "", date: "2026-11-21" }),
    devNote({ id: "d1", done: MODULE_ERROR }),
  ]);
  const index = buildErrorIndex(past);

  it("パスと行番号だけ違うエラーで、過去の記録と直し方が見つかる", () => {
    const input = "Error: Cannot find module './components/Bar'\n    at Object.<anonymous> (lib/util/x.ts:99:1)";
    const result = findSimilarErrors(input, index);
    expect(result.map((r) => [r.note.id, r.note.fix])).toEqual([["m1", "import のパスを直した"]]);
    expect(result[0].score).toBe(1);
  });

  it("エラー以外の種類は対象にしない", () => {
    expect(index.map((e) => e.note.id).sort()).toEqual(["m1", "t1"]);
  });

  it("編集中の記録自身は除く", () => {
    expect(findSimilarErrors(MODULE_ERROR, index, "m1")).toEqual([]);
  });

  it("最大3件、係数の高い順。同じ係数なら新しい順（index の並び）", () => {
    const many = sortNotes(
      ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"].map((date, i) =>
        errorNote({ id: `n${i}`, date, errorText: `Error: Cannot find module './M${i}'` }),
      ),
    );
    const near = errorNote({ id: "near", date: "2026-10-01", errorText: "Error: Cannot find modules" });
    const result = findSimilarErrors("Error: Cannot find module 'x/y'", buildErrorIndex([...many, near]));
    expect(result.map((r) => r.note.id)).toEqual(["n3", "n2", "n1"]);
    const withNear = findSimilarErrors("Error: Cannot find modules", buildErrorIndex([many[0], near]));
    expect(withNear.map((r) => r.note.id)).toEqual(["near", "n3"]);
    expect(withNear[0].score).toBeGreaterThan(withNear[1].score);
  });
});

describe("NT08: 表示しない場合と境界", () => {
  it("無関係なエラーは表示しない", () => {
    const index = buildErrorIndex([errorNote({ errorText: "TypeError: Cannot read properties of undefined (reading 'map')" })]);
    expect(findSimilarErrors("npm ERR! code ERESOLVE unable to resolve dependency tree", index)).toEqual([]);
    expect(findSimilarErrors("Hydration failed because the server rendered HTML didn't match the client.", index)).toEqual([]);
  });

  it("短すぎる文（2文字の集合が8未満）は判定しない。8ちょうどは判定する", () => {
    // "abcdefgh" は 7個、"abcdefghi" は 8個
    expect(bigrams(normalizeErrorText("abcdefgh")).size).toBe(7);
    expect(errorSimilarity("abcdefgh", "abcdefgh")).toBeNull();
    expect(errorSimilarity("abcdefghi", "abcdefghi")).toBe(1);
    expect(findSimilarErrors("abcdefgh", buildErrorIndex([errorNote({ errorText: "abcdefgh" })]))).toEqual([]);
    expect(findSimilarErrors("abcdefghi", buildErrorIndex([errorNote({ errorText: "abcdefghi" })]))).toHaveLength(1);
  });

  it("過去の記録が短すぎる場合も対象にしない", () => {
    expect(buildErrorIndex([errorNote({ errorText: "Error" })])).toEqual([]);
  });

  it("0.55 ちょうどは表示し、0.50 は表示しない", () => {
    const base = "abcdefghijklmnopqrstu"; // 20個
    const at055 = "abcdefghijklあいうえおかきくけ"; // 共通11個・計20個 → 22/40
    const at050 = "abcdefghijkあいうえおかきくけこ"; // 共通10個・計20個 → 20/40
    expect(errorSimilarity(base, at055)).toBe(0.55);
    expect(errorSimilarity(base, at050)).toBe(0.5);
    const index = buildErrorIndex([errorNote({ errorText: base })]);
    expect(findSimilarErrors(at055, index)).toHaveLength(1);
    expect(findSimilarErrors(at050, index)).toEqual([]);
  });

  it("計画時に確認した誤表示の例（仕様どおり 0.55 以上で表示される。backlog B-03 を参照）", () => {
    const ts = errorSimilarity(
      "Type error: TS2322: Type 'string' is not assignable to type 'number'.",
      "Type error: TS2345: Argument of type 'string' is not assignable to parameter of type 'number'.",
    );
    expect(ts).toBeGreaterThanOrEqual(0.55);
    expect(errorSimilarity("保存できませんでした。もう一度お試しください。", "読み込めませんでした。もう一度お試しください。")).toBeGreaterThanOrEqual(0.55);
  });
});
