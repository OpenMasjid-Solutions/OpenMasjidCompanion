// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

import { useEffect } from 'react';

/** How many forms on the page hold something that has not been saved or sent. */
let forms = 0;
export const anyUnsaved = (): boolean => forms > 0;

const ask = (e: BeforeUnloadEvent) => {
  e.preventDefault();
  e.returnValue = ''; // what older browsers go by
};

/** While `dirty`, the browser asks before a link or a reload takes this page away. Every link to
 *  OpenMasjidOS opens in this tab, so half-typed work would otherwise go with it. */
export function useUnsaved(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    if (forms++ === 0) window.addEventListener('beforeunload', ask);
    return () => {
      if (--forms === 0) window.removeEventListener('beforeunload', ask);
    };
  }, [dirty]);
}
