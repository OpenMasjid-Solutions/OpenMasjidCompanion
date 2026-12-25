// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * Where the masjid types how to be reached.
 *
 * **Every field is optional, and the form says so once rather than ten times.** A masjid with a
 * phone number and a WhatsApp group and nothing else should be able to fill in two boxes and
 * leave, without wondering whether the eight empty ones are a problem. Nothing here is required,
 * nothing is validated as you type, and what is left blank simply does not appear on anybody's
 * phone.
 *
 * Saved in one press rather than per field. Ten separate saves is ten chances for one of them to
 * fail silently, and a masjid filling this in is doing one job, not ten.
 */
import { useCallback, useEffect, useState } from 'react';
import { Check, Save } from 'lucide-react';
import { api } from '../api';
import { Note } from '../ui';
import { Card } from './Card';

const EMPTY = {
  phone: '',
  email: '',
  address: '',
  website: '',
  whatsapp: '',
  instagram: '',
  facebook: '',
  x: '',
  youtube: '',
  telegram: '',
};

type Contact = typeof EMPTY;
type Field = keyof Contact;

/**
 * The order they are asked for, which is roughly the order a masjid knows them in.
 *
 * `type`, `inputMode` and `autoComplete` are all set, and they are three different things doing
 * three different jobs: the type is what the browser validates and what a phone's keyboard reads,
 * the input mode is what that keyboard actually shows (a keypad, not a QWERTY somebody has to
 * switch out of), and the autocomplete token is what lets a volunteer fill their own masjid's
 * details in with one tap instead of typing a postcode from memory.
 */
const DETAILS: { id: Field; label: string; hint: string; type: string; mode: string; auto: string }[] = [
  { id: 'phone', label: 'Phone', hint: 'For example “+44 20 7946 0000”.', type: 'tel', mode: 'tel', auto: 'tel' },
  { id: 'email', label: 'Email', hint: '', type: 'email', mode: 'email', auto: 'email' },
  // `type: 'text'`, NOT 'url', and the hint above it is the reason. The server deliberately
  // accepts a bare domain and puts the https:// on itself (`coerceUrl`), so "masjid.org" is a
  // correct answer — and `type="url"` marks it `:invalid`. Nothing validates today, because
  // these inputs are not inside a <form>; the day somebody wraps them in one for keyboard
  // submit, this field would start refusing the exact answer the hint asks for. `inputMode`
  // gives the same keyboard without the claim.
  { id: 'website', label: 'Website', hint: 'For example “masjid.org”.', type: 'text', mode: 'url', auto: 'url' },
];

const LINKS: { id: Field; label: string; hint: string }[] = [
  { id: 'whatsapp', label: 'WhatsApp', hint: 'A group invite, or a chat link.' },
  { id: 'instagram', label: 'Instagram', hint: '' },
  { id: 'facebook', label: 'Facebook', hint: '' },
  { id: 'x', label: 'X', hint: '' },
  { id: 'youtube', label: 'YouTube', hint: '' },
  { id: 'telegram', label: 'Telegram', hint: '' },
];

/** The links are tucked away until the masjid has one, so a saved link is never hidden. */
export const hasLinks = (contact: Partial<Contact>): boolean => LINKS.some((f) => !!contact[f.id]);

export function ContactForm(): JSX.Element {
  const [form, setForm] = useState<Contact>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [linksOpen, setLinksOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const r = await api.get<{ contact: Contact }>('/api/admin/contact');
    if (r.ok) {
      setForm({ ...EMPTY, ...r.data.contact });
      setLinksOpen(hasLinks(r.data.contact));
    } else setError(r.error);
    setLoaded(true);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const set = (id: Field, v: string) => {
    setForm((f) => ({ ...f, [id]: v }));
    setOutcome('');
    setError('');
  };

  const save = async () => {
    setSaving(true);
    setError('');
    const r = await api.post<{ contact: Contact }>('/api/admin/contact', form);
    if (!r.ok) setError(r.error);
    else {
      // Echoed back from the server, not kept as typed: it is the server that turns
      // "masjid.org" into "https://masjid.org/" and drops what it will not accept, and the form
      // should show what is actually stored rather than what was asked for.
      setForm({ ...EMPTY, ...r.data.contact });
      setOutcome('Saved.');
    }
    setSaving(false);
  };

  return (
    <Card title="Contact details" sub="Shown under your prayer times in the app. Anything left blank is hidden.">
      {!loaded ? (
        <p className="card-body">
          <span className="spinner" />
        </p>
      ) : (
        <>
          <div className="form-grid">
          {DETAILS.map((f) => (
            <div className="field" key={f.id}>
              <label className="label" htmlFor={`contact-${f.id}`}>
                {f.label}
              </label>
              <input
                id={`contact-${f.id}`}
                className="input"
                type={f.type}
                inputMode={f.mode as 'tel' | 'email' | 'url'}
                autoComplete={f.auto}
                value={form[f.id]}
                onChange={(e) => set(f.id, e.target.value)}
              />
              {f.hint && <p className="hint">{f.hint}</p>}
            </div>
          ))}
          </div>

          <div className="field">
            <label className="label" htmlFor="contact-address">
              Address
            </label>
            {/* A textarea, because an address has lines. They are kept — this is the one
                field somebody may copy onto an envelope. */}
            <textarea
              id="contact-address"
              className="input textarea"
              rows={3}
              value={form.address}
              onChange={(e) => set('address', e.target.value)}
            />
            <p className="hint">A “Directions” button appears under it in the app.</p>
          </div>

          <details className="disclosure" open={linksOpen} onToggle={(e) => setLinksOpen(e.currentTarget.open)}>
            <summary>Social &amp; group links (optional)</summary>
            <div className="form-grid">
            {LINKS.map((f) => (
              <div className="field" key={f.id}>
                <label className="label" htmlFor={`contact-${f.id}`}>
                  {f.label}
                </label>
                {/* `type="text"` for the same reason as the website field above: the server
                    accepts "instagram.com/masjid" and completes it, so a browser marking that
                    invalid would be contradicting the app it is a form for. */}
                <input
                  id={`contact-${f.id}`}
                  className="input"
                  type="text"
                  inputMode="url"
                  value={form[f.id]}
                  onChange={(e) => set(f.id, e.target.value)}
                  autoComplete="off"
                />
                {f.hint && <p className="hint">{f.hint}</p>}
              </div>
            ))}
            </div>
          </details>

          {error && <p className="form-error">{error}</p>}
          {outcome && (
            <div style={{ marginBlockStart: '0.7rem' }}>
              <Note icon={<Check size={16} aria-hidden="true" />}>{outcome}</Note>
            </div>
          )}

          <div className="card-actions">
            <button className="btn btn--primary" onClick={() => void save()} disabled={saving}>
              {saving ? <span className="spinner" /> : <Save size={15} aria-hidden="true" />}
              Save contact details
            </button>
          </div>
        </>
      )}
    </Card>
  );
}
