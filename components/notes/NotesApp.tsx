"use client";

import Link from "next/link";
import { Header } from "@/components/Header";
import { BackupSection } from "@/components/notes/BackupSection";
import { NoteForm, secondaryButton } from "@/components/notes/NoteForm";
import { NoteList } from "@/components/notes/NoteList";
import { NotesNotice } from "@/components/notes/NotesNotice";
import { useNotes } from "@/hooks/useNotes";
import {
  NOTES_BACK_LINK,
  NOTES_HEADING,
  NOTES_INTRO,
  NOTES_LOAD_ERROR_GUIDANCE,
  NOTES_LOAD_ERROR_MESSAGES,
  NOTES_STORAGE_NOTE,
  notesRetryStillFailingMessage,
} from "@/lib/notes-messages";

export function NotesApp() {
  const state = useNotes();

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-6">
      <Header />
      <nav className="mt-4">
        <Link
          href="/"
          className="inline-flex min-h-12 items-center rounded-xl text-accent underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {NOTES_BACK_LINK}
        </Link>
      </nav>
      <h2 className="mt-2 text-2xl font-bold">{NOTES_HEADING}</h2>
      <p className="mt-1 text-sm text-muted">{NOTES_INTRO}</p>

      <div className="mt-6">
        {state.phase === "loading" && (
          <p role="status" className="rounded-2xl bg-card p-4 text-muted">
            読み込み中…
          </p>
        )}

        {state.phase === "error" && (
          <section role="alert" className="mx-auto max-w-xl rounded-2xl border border-danger bg-card p-4">
            <h3 className="text-xl font-bold text-danger">{NOTES_LOAD_ERROR_MESSAGES[state.reason]}</h3>
            <p className="mt-2 text-sm">{NOTES_LOAD_ERROR_GUIDANCE}</p>
            <button type="button" onClick={state.retry} className={`${secondaryButton} mt-4 w-full`}>
              もう一度読み込む
            </button>
            <p aria-live="polite" className="mt-3 text-sm text-ink empty:hidden">
              {state.retryAttempts > 0 ? notesRetryStillFailingMessage(state.retryAttempts) : ""}
            </p>
          </section>
        )}

        {state.phase === "ready" && (
          <div className="grid gap-6 md:grid-cols-2 md:items-start">
            <section aria-labelledby="note-create-heading" className="min-w-0 rounded-2xl bg-card p-4">
              <h3 id="note-create-heading" className="mb-4 text-xl font-bold">
                記録する
              </h3>
              <NoteForm
                mode="create"
                draft={state.create.draft}
                date={state.create.date}
                today={state.today}
                errors={state.create.errors}
                similar={state.create.similar}
                onType={state.create.setType}
                onTitle={state.create.setTitle}
                onDate={state.create.setDate}
                onText={state.create.setText}
                onSubmit={state.create.submit}
              />
              <NotesNotice notice={state.notice} target="create" />
            </section>
            <NoteList state={state} />
          </div>
        )}
      </div>

      {/* ノート・習慣が読み込めない状態でも、バックアップから復元できるように常に表示する */}
      {state.phase !== "loading" && <BackupSection />}

      <p className="mt-6 text-sm text-muted">{NOTES_STORAGE_NOTE}</p>
    </main>
  );
}
