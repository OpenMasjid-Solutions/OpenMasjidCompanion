// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * Choosing the appeals that appear in the app.
 *
 * A switch per appeal in the masjid's own Donations, saved as it is pressed, with the ones that
 * are on kept at the top in the order phones show them. **Choosing is the feature**: a new appeal
 * is listed here but never shown until somebody turns it on, because a masjid running a private
 * staff appeal alongside a public Ramadan one does not want the first on a noticeboard.
 *
 * The other half of this screen is the honest reporting. An appeal can be deleted in Donations,
 * or stop accepting donations, or be on a test account that takes no real money — and every one
 * of those is invisible from here unless something says so. A tile that quietly vanishes from
 * musallis' phones with no explanation on this page is the failure this screen exists to prevent.
 */
import { type FormEvent, type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, CircleAlert, ExternalLink, RefreshCw, TriangleAlert, X } from 'lucide-react';
import { api } from '../api';
import { amount } from '../Give';
import { Note } from '../ui';
import { Card, Toggle } from './Card';
import { Returned } from './frame';
import { OS_ORIGIN } from '../embed';
import { DONATIONS, clearFocus, focusFor } from './jump';
import { useUnsaved } from './unsaved';
import { OsFix, OsLink, useOsUrl } from './osLink';

export interface AdminCampaign {
  /** The appeal's id in Donations. '' for a pasted link, which is known by its `url`. */
  id: string;
  url: string;
  title: string;
  health: 'ok' | 'gone' | 'off' | 'unreachable';
  /** Would a phone show it, if it is chosen? */
  canShow: boolean;
  /** Why it cannot take a donation. '' when it can. */
  notReady: string;
  /** It is Donations' payment setup that is missing. */
  needsPayments: boolean;
  /** Why we could not read it — the actual cause, not a shrug. */
  why: string;
  /** The same in one technical line. */
  detail: string;
  testMode: boolean;
  localOnly: boolean;
  goalAmount: number;
  raised: number;
  currency: string;
}

export interface AppealsData {
  /** Why the masjid's own appeals could not be listed or opened. `code` is '' when all is well. */
  source: { code: string; message: string };
  items: AdminCampaign[];
  available: AdminCampaign[];
  truncated: boolean;
  max: number;
}

export const keyOf = (c: AdminCampaign): string => c.id || c.url;

/** The same screen with a different set chosen: what is no longer chosen goes back to the rest. */
export function arrange(data: AppealsData, items: AdminCampaign[]): AppealsData {
  const on = new Set(items.map(keyOf));
  // A link has nowhere to go back to, and a deleted or switched-off appeal is not on offer.
  const off = [...data.items, ...data.available].filter((c) => !on.has(keyOf(c)) && c.id && c.health === 'ok');
  return { ...data, items, available: off };
}

/** One step up (-1) or down (1). Off either end changes nothing. */
export function moved(items: AdminCampaign[], index: number, by: -1 | 1): AdminCampaign[] {
  const to = index + by;
  if (to < 0 || to >= items.length) return items;
  const next = [...items];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

export const refOf = (c: AdminCampaign): { id: string } | { link: string } => (c.id ? { id: c.id } : { link: c.url });

/** Donations is not here to list anything, so a link is the only way to add an appeal. */
const LINKS_ONLY = ['not_granted', 'target_not_installed', 'not_embedded'];

/** `visit` changes each time a link arrives at the panel, which may point at an appeal. */
export function Appeals({ visit, onChanged }: { visit: number; onChanged: () => void }): JSX.Element {
  const [data, setData] = useState<AppealsData | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  /** Read out by a screen reader, which cannot see a row change places. */
  const [said, setSaid] = useState('');
  /** The appeal a link asked for: its key, '' for none, or null when it is not in the list. */
  const [here, setHere] = useState<string | null>('');
  /** The control to go back to: a row that moves takes the keyboard's place with it. */
  const focusOn = useRef<string[]>([]);

  const returned = useContext(Returned);
  useEffect(() => {
    void api.get<AppealsData>('/api/admin/campaigns').then((r) => {
      if (r.ok) setData(r.data);
      else setError(r.error);
    });
  }, [returned]);

  useEffect(() => {
    if (busy || focusOn.current.length === 0) return;
    const el = focusOn.current.map((id) => document.getElementById(id)).find((e) => e && !(e as HTMLButtonElement).disabled);
    focusOn.current = [];
    el?.focus();
  }, [busy]);

  // A link to one appeal finds it and points at it. It never presses anything, above all not its switch.
  const loaded = !!data;
  useEffect(() => {
    const want = loaded && data ? focusFor('appeals') : '';
    if (!want || !data) return;
    const found = [...data.items, ...data.available].find((c) => c.id === want);
    setHere(found ? keyOf(found) : null);
    if (found) {
      const row = document.getElementById(`row-${domId(found)}`);
      row?.scrollIntoView({ block: 'center' });
      row?.focus({ preventScroll: true });
    }
    clearFocus();
    // Later changes to the list are not another visit.
  }, [loaded, visit]);

  /** Shown at once and saved; put back if it did not save. */
  const save = async (items: AdminCampaign[], say: string, focus: string[]) => {
    if (!data) return;
    setBusy('save');
    setError('');
    setSaid('');
    focusOn.current = focus;
    setData(arrange(data, items));
    const r = await api.post<AppealsData>('/api/admin/campaigns', { items: items.map(refOf) });
    if (r.ok) {
      setData(r.data);
      setSaid(say);
      onChanged();
    } else {
      setData(data);
      setError(r.error);
    }
    setBusy('');
  };

  /** Resolves to what went wrong, or ''. The error belongs beside the field it is about. */
  const addLink = async (link: string): Promise<string> => {
    if (!data) return '';
    setBusy('link');
    setError('');
    const r = await api.post<AppealsData>('/api/admin/campaigns', { items: [...data.items.map(refOf), { link }] });
    if (r.ok) {
      setData(r.data);
      setSaid('Link added.');
      onChanged();
    }
    setBusy('');
    return r.ok ? '' : r.error;
  };

  const recheck = async () => {
    setBusy('refresh');
    setError('');
    const r = await api.post<AppealsData>('/api/admin/campaigns/refresh');
    if (r.ok) setData(r.data);
    else setError(r.error);
    setBusy('');
  };

  return (
    <AppealsCard data={data} here={here} busy={busy} error={error} said={said} onSave={(...a) => void save(...a)} onAddLink={addLink} onRecheck={() => void recheck()} />
  );
}

/** The card itself. Takes its data as props so a test can draw it without a server. */
export function AppealsCard({
  data,
  here = '',
  busy = '',
  error = '',
  said = '',
  onSave,
  onAddLink,
  onRecheck,
}: {
  data: AppealsData | null;
  here?: string | null;
  busy?: string;
  error?: string;
  said?: string;
  onSave: (items: AdminCampaign[], say: string, focus: string[]) => void;
  onAddLink: (link: string) => Promise<string>;
  onRecheck: () => void;
}): JSX.Element {
  const items = data?.items ?? [];
  const available = data?.available ?? [];
  const showing = items.filter((c) => c.canShow).length;
  const full = !!data && items.length >= data.max;
  const linked = !!useOsUrl('/');
  const linksOnly = !!data && LINKS_ONLY.includes(data.source.code);

  const step = (i: number, by: -1 | 1) => {
    const id = domId(items[i]);
    const [same, other] = by < 0 ? ['up', 'down'] : ['down', 'up'];
    onSave(moved(items, i, by), `${items[i].title} is now number ${i + 1 + by} of ${items.length}.`, [`${same}-${id}`, `${other}-${id}`]);
  };

  return (
    <Card
      title="Donation appeals"
      badge={
        items.length > 0 ? (
          <span className={showing === items.length ? 'badge badge--ok' : 'badge badge--warn'}>
            {showing === items.length ? `${showing} showing` : `${showing} of ${items.length} showing`}
          </span>
        ) : null
      }
      sub="Turn on the appeals people should see in the app. They give on your own donation page; this app never handles money."
    >
      {!data && !error && (
        <p className="card-body">
          <span className="spinner" />
        </p>
      )}

      {here === null && (
        <Note tone="warn" icon={<TriangleAlert size={16} aria-hidden="true" />}>
          <span role="status">The appeal you were looking for isn&rsquo;t in this list. It may have been switched off or deleted in Donations.</span>
        </Note>
      )}

      {data?.source.message && (
        // Not having Donations here is a way of being set up, not a fault.
        <Note tone={linksOnly ? 'info' : 'warn'} icon={linksOnly ? undefined : <TriangleAlert size={16} aria-hidden="true" />}>
          {data.source.message} <OsFix code={data.source.code} app="donations" />
        </Note>
      )}

      {data && !data.source.code && items.length === 0 && available.length === 0 && (
        <Note>
          No appeals yet. Create one in OpenMasjid Donations and it will appear here. <OsFix code="empty" app="donations" />
        </Note>
      )}

      {items.length > 0 && (
        <>
          <h3 className="appeal-head">In the app, in this order</h3>
          <ol className="appeal-list">
            {items.map((c, i) => (
              <Row key={keyOf(c)} c={c} here={here === keyOf(c)} chosen>
                {items.length > 1 && (
                  <>
                    <button
                      type="button"
                      id={`up-${domId(c)}`}
                      className="btn appeal-row__move"
                      aria-label={`Move ${c.title} up`}
                      title="Move up"
                      disabled={!!busy || i === 0}
                      onClick={() => step(i, -1)}
                    >
                      <ArrowUp size={16} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      id={`down-${domId(c)}`}
                      className="btn appeal-row__move"
                      aria-label={`Move ${c.title} down`}
                      title="Move down"
                      disabled={!!busy || i === items.length - 1}
                      onClick={() => step(i, 1)}
                    >
                      <ArrowDown size={16} aria-hidden="true" />
                    </button>
                  </>
                )}
                {/* A switch promises it can be switched back. These two cannot be, so they say so. */}
                {!c.id || c.health === 'gone' ? (
                  <button
                    type="button"
                    className="btn appeal-row__move"
                    aria-label={`Remove ${c.title}`}
                    title="Remove"
                    disabled={!!busy}
                    onClick={() => onSave(items.filter((x) => x !== c), `${c.title} removed.`, [])}
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                ) : (
                  <Toggle
                    id={`on-${domId(c)}`}
                    checked
                    disabled={!!busy}
                    label={`Show ${c.title} in the app`}
                    onChange={() => onSave(items.filter((x) => x !== c), `${c.title} is no longer in the app.`, [`on-${domId(c)}`])}
                  />
                )}
              </Row>
            ))}
          </ol>
        </>
      )}

      {available.length > 0 && (
        <>
          <h3 className="appeal-head">Not showing</h3>
          {full && <p className="hint">You have {data?.max} in the app, which is the most it shows. Turn one off to choose another.</p>}
          <ul className="appeal-list">
            {available.map((c) => (
              <Row key={keyOf(c)} c={c} here={here === keyOf(c)}>
                <Toggle
                  id={`on-${domId(c)}`}
                  checked={false}
                  disabled={!!busy || full}
                  label={`Show ${c.title} in the app`}
                  onChange={() => onSave([...items, c], `${c.title} is in the app, last in the list.`, [`on-${domId(c)}`])}
                />
              </Row>
            ))}
          </ul>
        </>
      )}

      {data?.truncated && <p className="hint">Donations has more appeals than it could list here, so some may be missing.</p>}

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <p className="sr-only" role="status">
        {said}
      </p>

      {data && <LinkForm key={String(linksOnly)} startOpen={linksOnly || items.some((c) => !c.id)} full={full} max={data.max} busy={busy} onAdd={onAddLink} />}

      {data && (
        <div className="card-actions">
          <button type="button" className="btn" onClick={onRecheck} disabled={!!busy}>
            {busy === 'refresh' ? <span className="spinner" /> : <RefreshCw size={15} aria-hidden="true" />}
            Check again
          </button>
          {linked && !linksOnly && <OsLink to={DONATIONS.appeals}>Manage appeals in Donations</OsLink>}
        </div>
      )}
    </Card>
  );
}

/** For a Donations that is not on this box. */
function LinkForm({ startOpen, full, max, busy, onAdd }: { startOpen: boolean; full: boolean; max: number; busy: string; onAdd: (link: string) => Promise<string> }): JSX.Element {
  const [open, setOpen] = useState(startOpen);
  const [link, setLink] = useState('');
  useUnsaved(link.trim() !== '');
  const [error, setError] = useState('');

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const problem = await onAdd(link.trim());
    setError(problem);
    // Left exactly as typed when it was refused, with the mistake still in it.
    if (!problem) setLink('');
  };

  return (
    <details className="disclosure appeal-link" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Add a link from another site (optional)</summary>
      <form onSubmit={(e) => void add(e)}>
        <div className="field">
          <label className="label" htmlFor="appeal-link">
            Appeal link
          </label>
          <div className="appeal-link__row">
            <input
              id="appeal-link"
              className="input"
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              maxLength={2000}
              value={link}
              placeholder="https://give.example.org/ramadan"
              aria-describedby="appeal-link-hint"
              onChange={(e) => {
                setLink(e.target.value);
                setError('');
              }}
            />
            <button className="btn btn--primary" disabled={!!busy || full || !link.trim()}>
              {busy === 'link' ? <span className="spinner" /> : 'Add'}
            </button>
          </div>
          <p className="hint" id="appeal-link-hint">
            {full
              ? `You have ${max} in the app, which is the most it shows. Take one out to add another.`
              : 'Only for an OpenMasjid Donations site that isn’t on this box. Copy the link from the appeal there.'}
          </p>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </form>
    </details>
  );
}

/** Safe inside an `id` attribute, whatever is in the link. */
/** "£1,200 raised of £5,000", or '' when there is nothing to say. */
export function raisedText(c: AdminCampaign): string {
  if (!(c.raised > 0 || c.goalAmount > 0)) return '';
  const raised = `${amount(c.raised, c.currency, '')} raised`;
  return c.goalAmount > 0 ? `${raised} of ${amount(c.goalAmount, c.currency, '')}` : raised;
}

const domId = (c: AdminCampaign): string => encodeURIComponent(keyOf(c));

/** One appeal, and every reason it might not be on a phone. */
function Row({ c, chosen = false, here, children }: { c: AdminCampaign; chosen?: boolean; here: boolean; children: ReactNode }): JSX.Element {
  // The server has worked out WHICH way it failed. Rendering its sentence beats re-deriving
  // one here from a status — "we couldn't reach it" on a link the admin has just opened in
  // their own browser names the one explanation they have already ruled out.
  const problem =
    c.health === 'gone'
      ? 'This appeal no longer exists in Donations, or its link has changed. It isn’t showing in the app.'
      : c.health === 'off'
        ? 'This appeal is switched off in Donations, so it isn’t showing in the app. It comes back when you switch it on there.'
        : c.health === 'unreachable'
          ? c.why || 'We couldn’t reach this appeal. If OpenMasjid Donations is restarting, this clears on its own.'
          : c.notReady
            ? `${c.notReady}${chosen ? ' It isn’t showing in the app until then.' : ''}`
            : '';
  const linked = !!useOsUrl('/');
  const raised = raisedText(c);

  return (
    <li id={`row-${domId(c)}`} tabIndex={-1} className={here ? 'appeal-row appeal-row--here' : 'appeal-row'}>
      <div className="appeal-row__main">
        <div className="appeal-row__title">
          {c.title}
          {chosen && <span className={c.canShow ? 'badge badge--ok' : 'badge badge--warn'}>{c.canShow ? 'Showing' : 'Hidden'}</span>}
        </div>
        {raised && <div className="appeal-row__raised tnum">{raised}</div>}
        {c.url && (
          // Our own Donations opens in this tab like every OpenMasjid app. A pasted link is somebody else's site.
          <a className="appeal-row__url" href={c.url} {...(c.id && !OS_ORIGIN ? { target: '_top' } : { target: '_blank', rel: 'noopener noreferrer' })}>
            {c.url}
            {!c.id && <ExternalLink size={12} aria-hidden="true" />}
          </a>
        )}

        {problem && (
          <p className="appeal-row__note">
            <CircleAlert size={14} aria-hidden="true" />
            <span>
              {problem}
              {linked && c.needsPayments && (
                <>
                  {' '}
                  <OsLink to={DONATIONS.payments}>Open payments in Donations</OsLink>
                </>
              )}
            </span>
          </p>
        )}

        {linked && c.id && c.health !== 'gone' && (
          <p className="appeal-row__edit">
            <OsLink to={DONATIONS.appeal(c.id)}>
              Edit in Donations<span className="sr-only">: {c.title}</span>
            </OsLink>
          </p>
        )}

        {/* The technical line, for whoever can act on it. Deliberately not hidden behind a
            "details" toggle: the person reading this is trying to fix a link, and one short
            line is not clutter when it is the only line that names the actual fault. */}
        {c.detail && <p className="appeal-row__detail">{c.detail}</p>}

        {/* Test mode does NOT hide the appeal — the masjid chose to feature it and Donations
            badges it on its own page. But an appeal on a test account takes no real money, and
            finding that out from a confused donor is the wrong way round. */}
        {c.testMode && (
          <p className="appeal-row__note appeal-row__note--warn">
            <TriangleAlert size={14} aria-hidden="true" />
            This appeal is on a test account, so it takes no real money.{chosen && c.canShow && ' It is still showing in the app.'}
          </p>
        )}

        {c.localOnly && (
          <p className="appeal-row__note appeal-row__note--warn">
            <TriangleAlert size={14} aria-hidden="true" />
            This link only works inside your building. A musalli&rsquo;s phone out on the street won&rsquo;t open it &mdash;
            use the https link from Donations&rsquo; own share button.
          </p>
        )}
      </div>
      <div className="appeal-row__controls">{children}</div>
    </li>
  );
}
