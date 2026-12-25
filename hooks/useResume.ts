"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { getServerTodaySnapshot, getTodaySnapshot, subscribeToday } from "@/lib/clock";
import { performCompleteRemaining } from "@/lib/notes-actions";
import type { ResumeNoticeKind } from "@/lib/notes-messages";
import {
  getNotesSnapshot,
  getNotesStorage,
  getServerNotesSnapshot,
  interpretNotesSnapshot,
  notifyNotesChanged,
  subscribeNotes,
} from "@/lib/notes-storage";
import { buildResumeView, type ResumeView } from "@/lib/resume";

export type ResumeState = {
  /** loading・error のときはカードを出さない。none は未完了の「残った事」がない */
  phase: "loading" | "error" | "none" | "ready";
  view: ResumeView | null;
  notice: ResumeNoticeKind | null;
  complete: () => void;
};

/**
 * トップページの再開カード。習慣（useRestartApp）とは別に、ノートの保存データだけを購読する。
 * ノートが壊れていても習慣の表示・記録には影響しない。
 */
export function useResume(): ResumeState {
  const snapshot = useSyncExternalStore(subscribeNotes, getNotesSnapshot, getServerNotesSnapshot);
  const today = useSyncExternalStore(subscribeToday, getTodaySnapshot, getServerTodaySnapshot);
  const load = useMemo(() => interpretNotesSnapshot(snapshot), [snapshot]);
  const [notice, setNotice] = useState<ResumeNoticeKind | null>(null);

  const view = useMemo(
    () => (load.status === "ready" && today !== null ? buildResumeView(load.data.notes, today) : null),
    [load, today],
  );

  const phase: ResumeState["phase"] =
    load.status === "loading" || today === null ? "loading" : load.status === "error" ? "error" : view ? "ready" : "none";

  return {
    phase,
    view,
    notice,
    complete: () => {
      if (load.status !== "ready" || !view) return;
      setNotice(null);
      const outcome = performCompleteRemaining({
        data: load.data,
        raw: load.raw,
        getStorage: getNotesStorage,
        id: view.note.id,
        remaining: view.note.remaining,
        nowIso: new Date().toISOString(),
      });
      switch (outcome.kind) {
        case "saved":
          setNotice(view.pendingCount > 1 ? "completedNext" : "completedLast");
          notifyNotesChanged();
          break;
        case "conflict":
          setNotice("conflict");
          notifyNotesChanged();
          break;
        case "saveFailed":
          setNotice("saveFailed"); // 通知しない＝表示は保存前のまま
          break;
        case "invalid":
          break;
      }
    },
  };
}
