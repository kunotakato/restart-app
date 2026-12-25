"use client";

import Link from "next/link";
import { useResume } from "@/hooks/useResume";
import { formatDisplayDate, isValidDayKey } from "@/lib/dates";
import {
  elapsedDaysText,
  NOTE_FIELD_LABELS,
  NOTES_OPEN_LINK,
  RESUME_COMPLETE_BUTTON,
  RESUME_FULL_TEXT_LINK,
  RESUME_HEADING,
  RESUME_NOTES_ERROR,
  RESUME_NOTICE_MESSAGES,
  resumePendingText,
} from "@/lib/notes-messages";

const wrap = "whitespace-pre-wrap [overflow-wrap:anywhere]";
const linkClass =
  "inline-flex min-h-12 items-center rounded-xl text-accent underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** トップページの見出しの下：再開カード（N-07）とノートへのリンク。習慣の状態に関係なく表示する */
export function ResumeSection() {
  const { phase, view, notice, complete } = useResume();
  const isError = notice === "saveFailed";

  return (
    <div className="mt-4">
      {phase === "ready" && view && (
        <section aria-labelledby="resume-heading" className="min-w-0 rounded-2xl border border-accent bg-card p-4">
          <h2 id="resume-heading" className="text-lg font-bold">
            {RESUME_HEADING}
          </h2>
          <p className="mt-1 text-sm text-muted">
            {isValidDayKey(view.note.date) ? formatDisplayDate(view.note.date) : view.note.date}・
            <span className="font-bold text-ink">{elapsedDaysText(view.elapsedDays)}</span>
          </p>
          <p className={`mt-1 font-bold ${wrap}`}>{view.note.title}</p>
          <p className="mt-2 text-sm text-muted">{NOTE_FIELD_LABELS.remaining}</p>
          <p id="resume-remaining" className={`${wrap} ${view.truncated ? "line-clamp-4" : ""}`}>
            {view.note.remaining}
          </p>
          {view.truncated && (
            <Link href="/notes" className={linkClass}>
              {RESUME_FULL_TEXT_LINK}
            </Link>
          )}
          <p className="mt-2 text-sm text-muted">{resumePendingText(view.pendingCount)}</p>
          <button
            type="button"
            onClick={complete}
            aria-describedby="resume-remaining"
            className="mt-3 min-h-12 w-full rounded-xl bg-accent px-4 font-bold text-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            {RESUME_COMPLETE_BUTTON}
          </button>
        </section>
      )}

      {phase === "error" && <p className="rounded-2xl bg-card p-4 text-sm">{RESUME_NOTES_ERROR}</p>}

      {/* 完了後にカードが消えても通知が残るよう、領域はカードの外に常に置く */}
      <p aria-live="polite" className="mt-3 text-sm text-ink empty:hidden">
        {notice && !isError ? RESUME_NOTICE_MESSAGES[notice] : ""}
      </p>
      <p role="alert" className="mt-3 rounded-xl border border-danger p-3 text-sm text-danger empty:hidden">
        {isError ? RESUME_NOTICE_MESSAGES.saveFailed : ""}
      </p>

      <nav aria-label="開発ノート" className="mt-2">
        <Link href="/notes" className={linkClass}>
          {NOTES_OPEN_LINK}
        </Link>
      </nav>
    </div>
  );
}
