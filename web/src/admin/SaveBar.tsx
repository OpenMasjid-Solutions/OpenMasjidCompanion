// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/** Under a form with changes in it: put them back, or save them. */
import { useUnsaved } from './unsaved';

export function SaveBar({ dirty, saving, onUndo, onSave }: { dirty: boolean; saving: boolean; onUndo: () => void; onSave: () => void }): JSX.Element | null {
  useUnsaved(dirty);
  if (!dirty) return null;
  return (
    <div className="c-savebar">
      <button type="button" className="btn" onClick={onUndo} disabled={saving}>
        Undo
      </button>
      <button type="button" className="btn btn--primary" onClick={onSave} disabled={saving}>
        {saving && <span className="spinner" />}
        Save changes
      </button>
    </div>
  );
}
