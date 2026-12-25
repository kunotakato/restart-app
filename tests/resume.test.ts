import { describe, expect, it } from "vitest";
import { performCompleteRemaining } from "@/lib/notes-actions";
import { interpretNotesSnapshot, NOTES_STORAGE_KEY, readNotesSnapshot } from "@/lib/notes-storage";
import { buildResumeView, isLongRemaining, isResumeCandidate } from "@/lib/resume";
import { STORAGE_KEY } from "@/lib/storage";
import { SAMPLE_JSON, TODAY } from "./helpers";
import { MemoryStorage } from "./memory-storage";
import { devNote, errorNote, learnNote, notesData, NOW } from "./notes-helpers";

const ids = (view: ReturnType<typeof buildResumeView>) => view?.note.id ?? null;

describe("NT09: 再開カードの対象", () => {
  const notes = [
    devNote({ id: "old", date: "2026-11-20", remaining: "古い残り" }),
    devNote({ id: "new", date: "2026-11-25", remaining: "新しい残り" }),
    devNote({ id: "sameDayEarly", date: "2026-11-24", createdAt: "2026-11-24T01:00:00.000Z" }),
    devNote({ id: "sameDayLate", date: "2026-11-24", createdAt: "2026-11-24T09:00:00.000Z" }),
    devNote({ id: "done", date: "2026-11-26", remainingDone: true }),
    devNote({ id: "blank", date: "2026-11-26", remaining: " 　\n" }),
    errorNote({ id: "err", date: "2026-11-26" }),
    learnNote({ id: "learn", date: "2026-11-26" }),
  ];

  it("最新の未完了の「残った事」を出す。件数は未完了の数", () => {
    const view = buildResumeView(notes, TODAY);
    expect(view).toMatchObject({ note: { id: "new" }, elapsedDays: 1, pendingCount: 4, truncated: false });
  });

  it("完了にすると次に新しいもの（同じ日なら作成日時の新しい方）、なくなれば null", () => {
    let current = notes;
    const order: (string | null)[] = [];
    for (let i = 0; i < 5; i++) {
      const view = buildResumeView(current, TODAY);
      order.push(ids(view));
      if (!view) break;
      current = current.map((n) => (n.id === view.note.id ? { ...view.note, remainingDone: true } : n));
    }
    expect(order).toEqual(["new", "sameDayLate", "sameDayEarly", "old", null]);
  });

  it("完了済み・残った事が空・開発以外は対象外", () => {
    expect(buildResumeView([notes[4], notes[5], notes[6], notes[7]], TODAY)).toBeNull();
    expect(buildResumeView([], TODAY)).toBeNull();
  });

  it("未来の日付は対象外。その日が来たら対象に戻る（承認5）", () => {
    const future = devNote({ id: "future", date: "2026-11-27" });
    const past = devNote({ id: "past", date: "2026-11-20" });
    expect(isResumeCandidate(future, TODAY)).toBe(false);
    expect(ids(buildResumeView([future, past], TODAY))).toBe("past");
    expect(buildResumeView([future], TODAY)).toBeNull();
    expect(buildResumeView([future, past], "2026-11-27")).toMatchObject({ note: { id: "future" }, elapsedDays: 0 });
  });

  it("長い「残った事」は省略の対象（5行以上、または120文字超）", () => {
    expect(isLongRemaining("a\nb\nc\nd")).toBe(false);
    expect(isLongRemaining("a\nb\nc\nd\ne")).toBe(true);
    expect(isLongRemaining("あ".repeat(120))).toBe(false);
    expect(isLongRemaining("あ".repeat(121))).toBe(true);
    expect(buildResumeView([devNote({ remaining: "x".repeat(500) })], TODAY)?.truncated).toBe(true);
  });
});

describe("NT10: 経過日数は暦日で数える（TZ別に実行）", () => {
  it.each([
    ["同じ日", "2026-11-26", "2026-11-26", 0],
    ["月末をまたぐ", "2026-11-30", "2026-12-01", 1],
    ["30日の月の末", "2026-04-30", "2026-05-02", 2],
    ["年末をまたぐ", "2026-12-31", "2027-01-01", 1],
    ["年をまたいで長く空く", "2026-12-25", "2027-01-10", 16],
    ["うるう年の2月", "2028-02-28", "2028-03-01", 2],
    ["平年の2月", "2027-02-28", "2027-03-01", 1],
    ["うるう日から1年", "2028-02-29", "2029-02-28", 365],
    ["夏時間の切り替え（米国）", "2026-11-01", "2026-11-02", 1],
    ["夏時間の切り替え（NZ）", "2026-09-27", "2026-09-28", 1],
  ])("%s：%s → %s は %i日", (_label, date, today, days) => {
    expect(buildResumeView([devNote({ date })], today)?.elapsedDays).toBe(days);
  });
});

describe("完了の保存", () => {
  function setup(notes = notesData(devNote({ id: "a", date: "2026-11-25" }), devNote({ id: "b", date: "2026-11-20" }))) {
    const raw = JSON.stringify(notes);
    const storage = new MemoryStorage({ [STORAGE_KEY]: SAMPLE_JSON, [NOTES_STORAGE_KEY]: raw });
    return { storage, raw, ctx: { data: notes, raw, getStorage: () => storage } };
  }
  const load = (storage: MemoryStorage) => {
    const state = interpretNotesSnapshot(readNotesSnapshot(() => storage));
    if (state.status !== "ready") throw new Error(state.status);
    return state.data;
  };

  it("NT09・NT15: 対象だけ完了になり、次の未完了が出る。restart:v1 は変わらない", () => {
    const { storage, ctx } = setup();
    const outcome = performCompleteRemaining({ ...ctx, id: "a", remaining: "検索を作る", nowIso: NOW });
    expect(outcome).toEqual({ kind: "saved" });
    const data = load(storage);
    expect(data.notes[0]).toMatchObject({ id: "a", remainingDone: true, updatedAt: NOW });
    expect(data.notes[1]).toEqual(devNote({ id: "b", date: "2026-11-20" }));
    expect(ids(buildResumeView(data.notes, TODAY))).toBe("b");
    expect(storage.peek(STORAGE_KEY)).toBe(SAMPLE_JSON);
  });

  it("表示中と違う「残った事」（別タブで書き換え済み）は完了にしない", () => {
    const { storage, raw, ctx } = setup();
    expect(performCompleteRemaining({ ...ctx, id: "a", remaining: "前の内容", nowIso: NOW })).toEqual({ kind: "conflict" });
    expect(performCompleteRemaining({ ...ctx, id: "none", remaining: "検索を作る", nowIso: NOW })).toEqual({ kind: "conflict" });
    expect(storage.peek(NOTES_STORAGE_KEY)).toBe(raw);
  });

  it("別タブでデータが変わっていたら保存しない。書き込み失敗時はそのまま", () => {
    const { storage, raw, ctx } = setup();
    storage.externalWrite(NOTES_STORAGE_KEY, JSON.stringify(notesData()));
    expect(performCompleteRemaining({ ...ctx, id: "a", remaining: "検索を作る", nowIso: NOW })).toEqual({ kind: "conflict" });
    const second = setup();
    second.storage.failSet = true;
    expect(performCompleteRemaining({ ...second.ctx, id: "a", remaining: "検索を作る", nowIso: NOW })).toEqual({ kind: "saveFailed" });
    expect(second.storage.peek(NOTES_STORAGE_KEY)).toBe(second.raw);
    expect(raw).toBe(second.raw);
  });
});
