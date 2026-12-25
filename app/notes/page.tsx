import type { Metadata } from "next";
import { NotesApp } from "@/components/notes/NotesApp";

export const metadata: Metadata = {
  title: "開発ノート｜RE:START",
  description: "エラー・開発・学習の記録をためて、あとで探せる開発ノート。記録はこの端末のブラウザの中だけに保存します。",
};

export default function NotesPage() {
  return <NotesApp />;
}
