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
 *
 * Details from the masjid's profile in OpenMasjidOS are offered and never assumed: whoever typed a
 * phone number there was not asked whether everybody may see it. So there is a switch, off until
 * somebody turns it on, and then each detail is chosen.
 */
import { useContext, useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { api } from '../api';
import { Note } from '../ui';
import { Card, SettingRow, Toggle } from './Card';
import { Returned } from './frame';
import { clearFocus, focusFor } from './jump';
import { OsLink } from './osLink';
import { SaveBar } from './SaveBar';
import { focusMain } from './Shell';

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
const DETAILS: { id: 'phone' | 'email' | 'website'; label: string; hint: string; type: string; mode: string; auto: string }[] = [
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

type OsField = 'phone' | 'email' | 'address' | 'website';

export interface ContactData {
  /** What was typed in this app, and nothing else. */
  contact: Contact;
  os: {
    /** False for an OpenMasjidOS that is too old to have a profile, or has not answered. */
    known: boolean;
    on: boolean;
    /** The details phones are shown from OpenMasjidOS. */
    fields: OsField[];
    values: Record<OsField, string>;
  };
}

/** What to send: only what was changed, so a detail that comes from OpenMasjidOS keeps coming from
 *  there. `picked` is the details that should now come from it. */
export function changesIn(saved: ContactData, form: Contact, picked: OsField[]): Partial<Contact> & { fromOs?: OsField[] } {
  const out: Partial<Contact> & { fromOs?: OsField[] } = {};
  for (const id of Object.keys(EMPTY) as Field[]) {
    if ((picked as Field[]).includes(id)) continue;
    if (form[id] !== saved.contact[id] || (saved.os.fields as Field[]).includes(id)) out[id] = form[id];
  }
  const fresh = picked.filter((id) => !saved.os.fields.includes(id));
  return fresh.length ? { ...out, fromOs: fresh } : out;
}

export function ContactForm(): JSX.Element {
  const [data, setData] = useState<ContactData | null>(null);
  const [error, setError] = useState('');

  const returned = useContext(Returned);
  useEffect(() => {
    void api.get<ContactData>('/api/admin/contact').then((r) => {
      if (r.ok) setData(r.data);
      else setError(r.error);
    });
  }, [returned]);

  useEffect(() => {
    if (!data || focusFor('contact') !== 'contact') return;
    const first = document.getElementById('contact-phone');
    first?.scrollIntoView({ block: 'center' });
    first?.focus({ preventScroll: true });
    clearFocus();
  }, [data]);

  return (
    <Card title="Contact details" sub="Shown under your prayer times in the app. Anything left blank is hidden.">
      {data ? <ContactFields data={data} /> : error ? <p className="form-error">{error}</p> : <p className="card-body"><span className="spinner" /></p>}
    </Card>
  );
}

/** The boxes themselves. Takes its data as props so a test can draw it without a server. */
export function ContactFields({ data }: { data: ContactData }): JSX.Element {
  const [saved, setSaved] = useState(data);
  const [form, setForm] = useState<Contact>({ ...EMPTY, ...data.contact });
  /** The details that come from OpenMasjidOS, including any just chosen and not saved yet. */
  const [picked, setPicked] = useState<OsField[]>(data.os.fields);
  const [linksOpen, setLinksOpen] = useState(() => hasLinks(data.contact));
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState('');
  const [error, setError] = useState('');
  // Asked again on the way back: only what OpenMasjidOS has may be new, and what is typed here stays.
  useEffect(() => setSaved((s) => ({ ...s, os: { ...s.os, known: data.os.known, values: data.os.values } })), [data]);
  const { os } = saved;
  const offers = Object.values(os.values).some(Boolean);

  const touched = () => {
    setOutcome('');
    setError('');
  };
  const fromOs = (id: Field): id is OsField => (picked as Field[]).includes(id);
  const valueOf = (id: Field): string => (fromOs(id) ? os.values[id] : form[id]);
  /** Typing over a detail from OpenMasjidOS makes it this app's own. */
  const set = (id: Field, v: string) => {
    setForm((f) => ({ ...f, [id]: v }));
    setPicked((p) => p.filter((x) => x !== id));
    touched();
  };

  /** Saved as it is pressed, like every switch, and without touching what is half-typed below. */
  const setUseOs = async (on: boolean) => {
    setSaving(true);
    touched();
    const r = await api.post<ContactData>('/api/admin/contact', { useOs: on });
    if (r.ok) {
      setSaved(r.data);
      if (!on) setPicked([]);
    } else setError(r.error);
    setSaving(false);
  };

  const save = async () => {
    setSaving(true);
    touched();
    const r = await api.post<ContactData>('/api/admin/contact', changesIn(saved, form, picked));
    if (!r.ok) setError(r.error);
    else {
      // Echoed back from the server, not kept as typed: it is the server that turns
      // "masjid.org" into "https://masjid.org/" and drops what it will not accept, and the form
      // should show what is actually stored rather than what was asked for.
      setSaved(r.data);
      setForm({ ...EMPTY, ...r.data.contact });
      setPicked(r.data.os.fields);
      setOutcome('Saved.');
      focusMain();
    }
    setSaving(false);
  };

  const undo = () => {
    setForm({ ...EMPTY, ...saved.contact });
    setPicked(saved.os.fields);
    touched();
    focusMain(); // the bar goes away with the keyboard's place in it
  };

  /** Under a box: where its detail comes from, or the offer to take it from OpenMasjidOS. */
  const source = (id: OsField): JSX.Element | null => {
    if (fromOs(id)) {
      return (
        <p className="hint">
          {os.values[id]
            ? 'From OpenMasjidOS. Type something different to use that here, or clear the box to hide it.'
            : os.known
              ? 'From OpenMasjidOS, where it is empty. It shows in the app once you add it there.'
              : 'From OpenMasjidOS, which isn’t answering just now.'}
        </p>
      );
    }
    if (!os.on || !os.values[id] || os.values[id] === form[id]) return null;
    return (
      <button
        type="button"
        className="btn contact-offer"
        onClick={() => {
          setPicked((p) => [...p, id]);
          touched();
          document.getElementById(`contact-${id}`)?.focus();
        }}
      >
        Use OpenMasjidOS&rsquo;s: {os.values[id]}
      </button>
    );
  };

  return (
        <>
          {(os.known || os.on) && (
            <SettingRow
              title="Use contact details from OpenMasjidOS"
              hint={
                os.on ? (
                  offers || !os.known ? (
                    'Choose below which ones everyone using the app can see, then save. Turning this off hides them.'
                  ) : (
                    <>
                      There are none there yet. Add them in <OsLink to="/settings/profile">OpenMasjidOS → Settings → Masjid profile</OsLink>.
                    </>
                  )
                ) : (
                  'Nothing from OpenMasjidOS is shown in the app until you turn this on and choose it.'
                )
              }
            >
              <Toggle checked={os.on} onChange={(on) => void setUseOs(on)} disabled={saving} label="Use contact details from OpenMasjidOS" />
            </SettingRow>
          )}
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
                value={valueOf(f.id)}
                onChange={(e) => set(f.id, e.target.value)}
              />
              {f.hint && !fromOs(f.id) && <p className="hint">{f.hint}</p>}
              {source(f.id)}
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
              value={valueOf('address')}
              onChange={(e) => set('address', e.target.value)}
            />
            <p className="hint">A “Directions” button appears under it in the app.</p>
            {source('address')}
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
          <div role="status">{outcome && <Note icon={<Check size={16} aria-hidden="true" />}>{outcome}</Note>}</div>

          <SaveBar dirty={Object.keys(changesIn(saved, form, picked)).length > 0} saving={saving} onUndo={undo} onSave={() => void save()} />
        </>
  );
}
