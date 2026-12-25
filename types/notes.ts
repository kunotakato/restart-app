import type { DayKey } from "@/types/restart";

export type NoteType = "error" | "dev" | "learn";

export type NoteBase = {
  id: string;
  title: string;
  /** 記録の日付（YYYY-MM-DD、端末のローカル暦日） */
  date: DayKey;
  /** ISO 8601 */
  createdAt: string;
  updatedAt: string;
};

export type ErrorNote = NoteBase & { type: "error"; errorText: string; cause: string; fix: string };
export type DevNote = NoteBase & {
  type: "dev";
  done: string;
  decided: string;
  remaining: string;
  remainingDone: boolean;
};
export type LearnNote = NoteBase & { type: "learn"; body: string };
export type Note = ErrorNote | DevNote | LearnNote;

/** localStorage（キー restart:notes:v1）に保存するデータ。restart:v1 とは独立 */
export type NotesData = { schemaVersion: 1; notes: Note[] };

/** 本文の項目名（種類ごとに使う項目が違う） */
export type NoteTextField = "errorText" | "cause" | "fix" | "done" | "decided" | "remaining" | "body";

/**
 * 入力フォームの内容。種類を切り替えても入力が消えないよう、全種類の項目を持つ。
 * date が null の間は「今日」に従う（本人が日付を変えるまで、日付の切り替わりで今日へ更新される）。
 */
export type NoteDraft = {
  type: NoteType;
  title: string;
  date: DayKey | null;
  remainingDone: boolean;
} & Record<NoteTextField, string>;
