import { countCodePoints } from "@/lib/records";
import { diffDays } from "@/lib/dates";
import { isBlank, sortNotes } from "@/lib/notes";
import type { DevNote, Note } from "@/types/notes";
import type { DayKey } from "@/types/restart";

/** カードでは数行で省略する。これを超える「残った事」には、ノートで全文を見るリンクを付ける */
export const RESUME_PREVIEW_MAX_LINES = 4;
export const RESUME_PREVIEW_MAX_LENGTH = 120;

export type ResumeView = {
  note: DevNote;
  /** 記録日から今日までの暦日数（0 = 今日） */
  elapsedDays: number;
  /** カードに出しているものを含む、未完了の「残った事」の件数 */
  pendingCount: number;
  /** 長いため省略して表示する */
  truncated: boolean;
};

/**
 * 再開カードの対象：開発の記録で、「残った事」が空でなく、完了していないもの。
 * 未来の日付の記録は対象外（経過日数が負にならないように）。その日が来たら対象に戻る（承認5）。
 */
export function isResumeCandidate(note: Note, today: DayKey): note is DevNote {
  return note.type === "dev" && !isBlank(note.remaining) && !note.remainingDone && diffDays(note.date, today) >= 0;
}

export function isLongRemaining(text: string): boolean {
  const lines = text.trim().split(/\r\n|\r|\n/).length;
  return lines > RESUME_PREVIEW_MAX_LINES || countCodePoints(text.trim()) > RESUME_PREVIEW_MAX_LENGTH;
}

/** 最新（date の降順、同じ日なら createdAt の降順）の未完了の「残った事」。なければ null */
export function buildResumeView(notes: readonly Note[], today: DayKey): ResumeView | null {
  const candidates = sortNotes(notes).filter((note): note is DevNote => isResumeCandidate(note, today));
  const note = candidates[0];
  if (!note) return null;
  return {
    note,
    elapsedDays: diffDays(note.date, today),
    pendingCount: candidates.length,
    truncated: isLongRemaining(note.remaining),
  };
}

/** 「残った事」を完了にする。元のデータは変更しない */
export function completeRemaining(note: DevNote, nowIso: string): DevNote {
  return { ...note, remainingDone: true, updatedAt: nowIso };
}
