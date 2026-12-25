"use client";

import { useEffect, useState } from "react";

/** value が ms のあいだ変わらなかったときだけ更新される値（文字列など、比較が安定する値に使う） */
export function useDebouncedValue<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}
