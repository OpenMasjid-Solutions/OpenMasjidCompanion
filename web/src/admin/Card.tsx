// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/** The pieces every admin card is built from, in OpenMasjidOS's own shapes. */
import type { ReactNode } from 'react';

export function Card({ title, badge, sub, children }: { title: string; badge?: ReactNode; sub?: ReactNode; children?: ReactNode }): JSX.Element {
  return (
    <section className="glass-raised panel">
      <div className="row-between">
        <h2 className="section-title">{title}</h2>
        {badge}
      </div>
      {sub && <p className="card-body">{sub}</p>}
      {children}
    </section>
  );
}

/** One setting: a plain name, one short line, and its control. */
export function SettingRow({ title, hint, children }: { title: string; hint: ReactNode; children: ReactNode }): JSX.Element {
  return (
    <div className="setting-row">
      <div className="setting-row__text">
        <div className="setting-row__title">{title}</div>
        <div className="setting-row__hint">{hint}</div>
      </div>
      {children}
    </div>
  );
}

export function Toggle({ checked, onChange, label, disabled, id }: { checked: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean; id?: string }): JSX.Element {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={checked ? 'toggle is-on' : 'toggle'}
      onClick={() => onChange(!checked)}
    />
  );
}
