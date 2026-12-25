import type { ErrorNote, Note } from "@/types/notes";

/**
 * 似たエラーの判定（要件 N-06・第5節）。AI や外部 API は使わず、ブラウザ内の純粋関数で計算する。
 *
 * 1. 空行を除き、キーワードを含む行を先頭から3行。なければ先頭3行
 * 2. NFKC・小文字にし、URL・ファイルパス・数字・記号を除く。空白の連続は1個にまとめる。先頭300文字
 * 3. 連続する2文字の集合の Dice 係数 2×共通数÷(Aの数+Bの数)
 * 4. 0.55 以上を「似たエラー」とし、高い順に最大3件。どちらかの集合が8未満なら判定しない
 */
export const SIMILARITY_THRESHOLD = 0.55;
export const MIN_BIGRAMS = 8;
export const MAX_SIMILAR = 3;
export const MAX_KEY_LINES = 3;
export const MAX_KEY_LENGTH = 300;
/** 入力が止まってから判定するまでの時間 */
export const SIMILAR_DEBOUNCE_MS = 300;

const KEYWORDS = ["error", "err!", "failed", "cannot", "エラー", "失敗", "できません"];

const URL_PATTERN = /\b(?:https?|file):\/\/\S+|\bwww\.\S+/gu;
/** スラッシュ・バックスラッシュを含む語（./Foo、src/app/page.tsx:12:3、C:\x\y など） */
const SLASH_PATH_PATTERN = /\S*[\\/]\S*/gu;
/** スラッシュを含まないファイル名（page.tsx:12 など）。拡張子を限定して誤判定を減らす */
const FILE_NAME_PATTERN =
  /[\p{L}\p{N}_.@-]+\.(?:[cm]?[jt]sx?|json|css|scss|html|md|mdx|vue|svelte|py|rb|go|rs|java|kt|swift|php|ya?ml|toml|lock|sh|env)(?::\d+)*\b/gu;
const DIGITS = /\p{N}+/gu;
/** 文字・結合文字・空白以外（記号・句読点）は空白に置き換える */
const SYMBOLS = /[^\p{L}\p{M}\s]+/gu;

/** 判定に使う行を選ぶ（手順1） */
export function selectKeyLines(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/).filter((line) => line.trim().length > 0);
  const hits = lines.filter((line) => {
    const lower = line.normalize("NFKC").toLowerCase();
    return KEYWORDS.some((word) => lower.includes(word));
  });
  return (hits.length > 0 ? hits : lines).slice(0, MAX_KEY_LINES);
}

/** 正規化（手順2） */
export function normalizeErrorText(text: string): string {
  const joined = selectKeyLines(text).join("\n").normalize("NFKC").toLowerCase();
  const cleaned = joined
    .replace(URL_PATTERN, " ")
    .replace(SLASH_PATH_PATTERN, " ")
    .replace(FILE_NAME_PATTERN, " ")
    .replace(DIGITS, "")
    .replace(SYMBOLS, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return Array.from(cleaned).slice(0, MAX_KEY_LENGTH).join("");
}

/** 連続する2文字（コードポイント単位）の集合（手順3） */
export function bigrams(normalized: string): Set<string> {
  const chars = Array.from(normalized);
  const set = new Set<string>();
  for (let i = 0; i + 1 < chars.length; i++) set.add(chars[i] + chars[i + 1]);
  return set;
}

export function diceCoefficient(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let common = 0;
  for (const gram of a) if (b.has(gram)) common++;
  return (2 * common) / (a.size + b.size);
}

/** 2つのエラー文の係数。どちらかの集合が8未満なら null（判定しない） */
export function errorSimilarity(a: string, b: string): number | null {
  const setA = bigrams(normalizeErrorText(a));
  const setB = bigrams(normalizeErrorText(b));
  if (setA.size < MIN_BIGRAMS || setB.size < MIN_BIGRAMS) return null;
  return diceCoefficient(setA, setB);
}

export type SimilarError = { note: ErrorNote; score: number };

/** 判定対象の過去のエラーを前もって集合にしておく（入力のたびに作り直さない） */
export type ErrorIndex = Array<{ note: ErrorNote; grams: Set<string> }>;

export function buildErrorIndex(notes: readonly Note[]): ErrorIndex {
  const index: ErrorIndex = [];
  for (const note of notes) {
    if (note.type !== "error") continue;
    const grams = bigrams(normalizeErrorText(note.errorText));
    if (grams.size >= MIN_BIGRAMS) index.push({ note, grams });
  }
  return index;
}

/**
 * 入力中のエラー文に似た過去のエラー（手順4・5）。excludeId は編集中の記録自身。
 * 係数の高い順、同じ係数なら index の並び（呼び出し側で新しい順にしておく）。
 */
export function findSimilarErrors(input: string, index: ErrorIndex, excludeId: string | null = null): SimilarError[] {
  const grams = bigrams(normalizeErrorText(input));
  if (grams.size < MIN_BIGRAMS) return [];
  const matches: SimilarError[] = [];
  for (const entry of index) {
    if (entry.note.id === excludeId) continue;
    const score = diceCoefficient(grams, entry.grams);
    if (score >= SIMILARITY_THRESHOLD) matches.push({ note: entry.note, score });
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, MAX_SIMILAR);
}
