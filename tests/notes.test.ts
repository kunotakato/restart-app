import { describe, expect, it } from "vitest";
import {
  addNote,
  createNote,
  draftFromNote,
  editNote,
  effectiveDate,
  emptyDraft,
  newNoteId,
  removeNote,
  setDraftText,
  sortNotes,
  validateDraft,
} from "@/lib/notes";
import { TODAY } from "./helpers";
import { devNote, draft, errorNote, learnNote, notesData, NOW } from "./notes-helpers";

describe("NT02: 入力検証", () => {
  it("タイトルが空・空白のみ（全角スペース含む）は empty", () => {
    expect(validateDraft(draft({ title: "" }), TODAY)).toMatchObject({ ok: false, errors: { title: "empty" } });
    expect(validateDraft(draft({ title: "　 \n" }), TODAY)).toMatchObject({ ok: false, errors: { title: "empty" } });
  });

  it("タイトルは前後の空白を除いて80文字まで、81文字は tooLong", () => {
    const ok = validateDraft(draft({ title: ` ${"あ".repeat(80)} ` }), TODAY);
    expect(ok.ok && ok.value.title).toBe("あ".repeat(80));
    expect(validateDraft(draft({ title: "あ".repeat(81) }), TODAY)).toMatchObject({
      ok: false,
      errors: { title: "tooLong" },
    });
  });

  it("絵文字はコードポイントで数える（😀×80 は可、×81 は不可）", () => {
    expect(validateDraft(draft({ title: "😀".repeat(80) }), TODAY).ok).toBe(true);
    expect(validateDraft(draft({ title: "😀".repeat(81) }), TODAY)).toMatchObject({ errors: { title: "tooLong" } });
  });

  it.each([
    ["error", "errorText"],
    ["dev", "done"],
    ["learn", "body"],
  ] as const)("%s の必須本文（%s）が空白のみなら empty", (type, field) => {
    const result = validateDraft({ ...emptyDraft(type), title: "t", [field]: " 　\n\t" }, TODAY);
    expect(result).toEqual({ ok: false, errors: { [field]: "empty" } });
  });

  it("任意項目は空でよい。本文は5,000文字まで、5,001文字は tooLong", () => {
    expect(validateDraft(draft({ errorText: "x".repeat(5000), cause: "", fix: "" }), TODAY).ok).toBe(true);
    expect(validateDraft(draft({ errorText: "x".repeat(5001) }), TODAY)).toMatchObject({
      errors: { errorText: "tooLong" },
    });
    expect(validateDraft(draft({ fix: "😀".repeat(5001) }), TODAY)).toMatchObject({ errors: { fix: "tooLong" } });
  });

  it("本文は字下げや改行をそのまま保存する（空白の判定にだけ trim を使う）", () => {
    const text = "  at foo (src/a.ts:1:2)\n    at bar\n";
    const result = validateDraft(draft({ errorText: text }), TODAY);
    expect(result.ok && result.value.texts.errorText).toBe(text);
  });

  it("選んだ種類の項目だけを検証する（他の種類の入力は無視）", () => {
    const result = validateDraft({ ...emptyDraft("learn"), title: "t", body: "b", errorText: "x".repeat(6000) }, TODAY);
    expect(result.ok).toBe(true);
  });

  it("明日の日付は futureDate、今日・過去は可", () => {
    expect(validateDraft(draft({ date: "2026-11-27" }), TODAY)).toMatchObject({ errors: { date: "futureDate" } });
    expect(validateDraft(draft({ date: TODAY }), TODAY).ok).toBe(true);
    expect(validateDraft(draft({ date: "2025-01-01" }), TODAY).ok).toBe(true);
  });

  it("実在しない日付・形式違いは invalidDate", () => {
    expect(validateDraft(draft({ date: "2026-02-30" }), TODAY)).toMatchObject({ errors: { date: "invalidDate" } });
    expect(validateDraft(draft({ date: "" }), TODAY)).toMatchObject({ errors: { date: "invalidDate" } });
  });

  it("編集で日付を変えていなければ、未来の日付でも保持できる", () => {
    expect(validateDraft(draft({ date: "2026-12-01" }), TODAY, "2026-12-01").ok).toBe(true);
    expect(validateDraft(draft({ date: "2026-12-02" }), TODAY, "2026-12-01")).toMatchObject({
      errors: { date: "futureDate" },
    });
  });

  it("複数の誤りはまとめて返す", () => {
    const result = validateDraft({ ...emptyDraft("dev"), date: "2026-11-27" }, TODAY);
    expect(result).toEqual({ ok: false, errors: { title: "empty", date: "futureDate", done: "empty" } });
  });
});

describe("NT02（承認6）: 登録フォームの日付", () => {
  it("本人が変えていない（null）間は今日に従い、日付が変われば新しい今日になる", () => {
    const d = emptyDraft();
    expect(effectiveDate(d, "2026-11-26")).toBe("2026-11-26");
    expect(effectiveDate(d, "2026-11-27")).toBe("2026-11-27");
  });

  it("変更済みならそのまま残す", () => {
    const d = { ...emptyDraft(), date: "2026-11-20" };
    expect(effectiveDate(d, "2026-11-27")).toBe("2026-11-20");
  });
});

describe("編集（承認3）: 残った事と完了のチェック", () => {
  it("残った事を書き換えるとチェックが外れ、付け直せる。保存時の状態を正とする", () => {
    let d = draftFromNote(devNote({ remainingDone: true }));
    expect(d.remainingDone).toBe(true);
    d = setDraftText(d, "remaining", "別の作業");
    expect(d.remainingDone).toBe(false);
    d = { ...d, remainingDone: true };
    const result = validateDraft(d, TODAY);
    expect(result.ok && result.value.remainingDone).toBe(true);
  });

  it("同じ値の入力や他の項目の変更では外れない", () => {
    const d = draftFromNote(devNote({ remainingDone: true }));
    expect(setDraftText(d, "remaining", d.remaining).remainingDone).toBe(true);
    expect(setDraftText(d, "done", "追記").remainingDone).toBe(true);
  });

  it("残った事が空なら完了にしない", () => {
    const result = validateDraft({ ...draftFromNote(devNote()), remaining: " ", remainingDone: true }, TODAY);
    expect(result.ok && result.value.remainingDone).toBe(false);
  });

  it("編集は id・作成日時を保ち、更新日時だけ変える", () => {
    const note = errorNote();
    const valid = validateDraft({ ...draftFromNote(note), title: "新しい題" }, TODAY);
    if (!valid.ok) throw new Error("invalid");
    const edited = editNote(note, valid.value, NOW);
    expect(edited).toMatchObject({ id: "e1", type: "error", title: "新しい題", createdAt: note.createdAt, updatedAt: NOW });
  });
});

describe("並び順・追加・削除", () => {
  it("date の降順、同じ日なら createdAt の降順", () => {
    const a = errorNote({ id: "a", date: "2026-11-20", createdAt: "2026-11-20T01:00:00.000Z" });
    const b = learnNote({ id: "b", date: "2026-11-20", createdAt: "2026-11-20T05:00:00.000Z" });
    const c = devNote({ id: "c", date: "2026-11-25", createdAt: "2026-11-01T00:00:00.000Z" });
    expect(sortNotes([a, b, c]).map((n) => n.id)).toEqual(["c", "b", "a"]);
  });

  it("同じ日付・同じ作成日時なら、後から追加したものが先", () => {
    const first = errorNote({ id: "first" });
    const second = errorNote({ id: "second" });
    const data = addNote(addNote(notesData(), first), second);
    expect(sortNotes(data.notes).map((n) => n.id)).toEqual(["second", "first"]);
  });

  it("削除は対象だけを除き、元のデータは変更しない", () => {
    const data = notesData(errorNote(), devNote(), learnNote());
    const next = removeNote(data, "d1");
    expect(next.notes.map((n) => n.id)).toEqual(["e1", "l1"]);
    expect(data.notes).toHaveLength(3);
  });

  it("NT01: 3種類を作成できる", () => {
    const make = (d: Parameters<typeof validateDraft>[0]) => {
      const v = validateDraft(d, TODAY);
      if (!v.ok) throw new Error(JSON.stringify(v.errors));
      return createNote(v.value, "id", NOW);
    };
    expect(make(draft())).toMatchObject({ type: "error", errorText: "エラー文", cause: "", fix: "", date: TODAY });
    expect(make({ ...emptyDraft("dev"), title: "t", done: "d", remaining: "r" })).toMatchObject({
      type: "dev",
      done: "d",
      remaining: "r",
      remainingDone: false,
    });
    expect(make({ ...emptyDraft("learn"), title: "t", body: "b" })).toEqual({
      id: "id",
      type: "learn",
      title: "t",
      date: TODAY,
      createdAt: NOW,
      updatedAt: NOW,
      body: "b",
    });
  });
});

describe("ID", () => {
  it("getRandomValues から UUID v4 形式を作る", () => {
    const id = newNoteId((b) => b.fill(0xff));
    expect(id).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
    expect(newNoteId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(newNoteId()).not.toBe(newNoteId());
  });
});
