import { noteTexts } from "@/lib/notes";
import type { Note, NoteType } from "@/types/notes";

export type NoteTypeFilter = "all" | NoteType;

/** 全角半角（NFKC）と大文字小文字をそろえる。全角スペースは半角スペースになる */
export function normalizeForSearch(value: string): string {
  return value.normalize("NFKC").toLowerCase();
}

/** 検索語を空白（全角を含む）で区切る。空なら [] */
export function parseSearchQuery(query: string): string[] {
  return normalizeForSearch(query).split(/\s+/u).filter((term) => term.length > 0);
}

/**
 * 1件の検索対象。タイトル・日付・種類ごとの本文をすべて含める。
 * 項目の間は改行で区切り、検索語（空白を含まない）が項目をまたいで一致しないようにする。
 */
export function noteSearchText(note: Note): string {
  const texts = noteTexts(note).map(([, value]) => value);
  return normalizeForSearch([note.title, note.date, ...texts].join("\n"));
}

/** 種類の絞り込みと検索（AND）の両方に合うものだけを、元の並びのまま返す */
export function filterNotes(notes: readonly Note[], type: NoteTypeFilter, query: string): Note[] {
  const terms = parseSearchQuery(query);
  return notes.filter((note) => {
    if (type !== "all" && note.type !== type) return false;
    if (terms.length === 0) return true;
    const text = noteSearchText(note);
    return terms.every((term) => text.includes(term));
  });
}
