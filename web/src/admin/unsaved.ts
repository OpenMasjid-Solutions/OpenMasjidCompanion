// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

import { useEffect } from 'react';

/** How many forms on the page hold something that has not been saved or sent. */
let forms = 0;
export const anyUnsaved = (): boolean => forms > 0;

/** The dashboard, when it shows us in its page: it can take us away without `beforeunload` asking. */
let tell: (dirty: boolean) => void = () => undefined;
export function onUnsaved(listener: (dirty: boolean) => void): () => void {
  tell = listener;
  return () => {
    tell = () => undefined;
  };
}

const ask = (e: BeforeUnloadEvent) => {
  e.preventDefault();
  e.returnValue = ''; // what older browsers go by
};

/** One form holds something, until the returned function is called. */
export function holdUnsaved(): () => void {
  if (forms++ === 0) {
    window.addEventListener('beforeunload', ask);
    tell(true);
  }
  return () => {
    if (--forms === 0) {
      window.removeEventListener('beforeunload', ask);
      tell(false);
    }
  };
}

/** While `dirty`, the browser asks before a link or a reload takes this page away. Every link to
 *  OpenMasjidOS opens in this tab, so half-typed work would otherwise go with it. */
export function useUnsaved(dirty: boolean): void {
  useEffect(() => (dirty ? holdUnsaved() : undefined), [dirty]);
}
