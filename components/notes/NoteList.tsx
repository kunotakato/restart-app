import { inputClass } from "@/components/notes/NoteForm";
import { NoteItem } from "@/components/notes/NoteItem";
import { NotesNotice } from "@/components/notes/NotesNotice";
import type { NotesState } from "@/hooks/useNotes";
import { NOTE_TYPES } from "@/lib/notes";
import { NOTE_TYPE_LABELS, NOTES_EMPTY, NOTES_NO_MATCH, notesCountText } from "@/lib/notes-messages";
import type { NoteTypeFilter } from "@/lib/notes-search";

type Ready = Extract<NotesState, { phase: "ready" }>;

const FILTERS: NoteTypeFilter[] = ["all", ...NOTE_TYPES];

export function NoteList({ state }: { state: Ready }) {
  return (
    <section aria-labelledby="notes-list-heading" className="min-w-0">
      <h3 id="notes-list-heading" className="text-xl font-bold">
        記録をさがす
      </h3>

      <div className="mt-3 grid gap-4 rounded-2xl bg-card p-4">
        <div>
          <label htmlFor="notes-search" className="block font-medium">
            検索
          </label>
          <input
            id="notes-search"
            type="search"
            value={state.query}
            onChange={(event) => state.setQuery(event.target.value)}
            placeholder="例：module 型"
            autoComplete="off"
            aria-describedby="notes-search-help"
            className={`${inputClass} min-h-12`}
          />
          <p id="notes-search-help" className="mt-1 text-sm text-muted">
            言葉の一部で全項目を探します。空白で区切ると、すべての言葉を含むものだけを表示します。
          </p>
        </div>
        <fieldset>
          <legend className="font-medium">種類で絞り込む</legend>
          <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {FILTERS.map((value) => (
              <label
                key={value}
                className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border border-muted bg-canvas px-2 has-checked:border-accent has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent"
              >
                <input
                  type="radio"
                  name="notes-filter"
                  value={value}
                  checked={state.typeFilter === value}
                  onChange={() => state.setTypeFilter(value)}
                  className="size-5 accent-accent"
                />
                {value === "all" ? "すべて" : NOTE_TYPE_LABELS[value]}
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      <NotesNotice notice={state.notice} target="list" />

      <p aria-live="polite" className="mt-3 text-sm text-muted">
        {state.total === 0 ? NOTES_EMPTY : state.notes.length === 0 ? NOTES_NO_MATCH : notesCountText(state.notes.length, state.total)}
      </p>

      {state.notes.length > 0 && (
        <ul className="mt-3 grid gap-4">
          {state.notes.map((note) => (
            <NoteItem key={note.id} note={note} state={state} />
          ))}
        </ul>
      )}
    </section>
  );
}
