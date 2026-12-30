// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/** A round button in the top bar that opens a short list. A button that shows some links, not an
 *  ARIA menu: that role promises arrow keys. */
import { useEffect, useRef, useState, type ReactNode } from 'react';

export function Menu({ label, icon, className = '', children }: { label: string; icon: ReactNode; className?: string; children: (close: () => void) => ReactNode }): JSX.Element {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className={`menu-wrap ${className}`} ref={wrap}>
      <button ref={button} type="button" className="c-roundbtn" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={label}>
        {icon}
      </button>
      {open && <div className="menu">{children(() => setOpen(false))}</div>}
    </div>
  );
}
