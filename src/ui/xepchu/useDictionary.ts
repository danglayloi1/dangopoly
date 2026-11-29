import { useEffect, useState } from 'react';
import { unpackDictionary, type Dictionary } from '../../games/xepchu/words';

// The dictionary is big (about 600 KB), so it's only fetched when a word game opens, and kept after that.
let cached: Dictionary | null = null;
let loading: Promise<Dictionary> | null = null;

export function loadDictionary(): Promise<Dictionary> {
  if (cached) return Promise.resolve(cached);
  loading ??= import('../../games/xepchu/dawg').then((m) => (cached = unpackDictionary(m.DAWG, m.ROOT)));
  return loading;
}

/** The dictionary, or null while it's still loading. */
export function useDictionary(): Dictionary | null {
  const [dict, setDict] = useState<Dictionary | null>(cached);
  useEffect(() => {
    if (dict) return;
    let live = true;
    void loadDictionary().then((d) => live && setDict(d));
    return () => {
      live = false;
    };
  }, [dict]);
  return dict;
}
