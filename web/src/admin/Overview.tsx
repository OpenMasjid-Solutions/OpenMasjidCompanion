// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/** The first page: what still needs doing, then how the app is getting on. Every figure is one this app
 *  holds. Where there is none it says so, and never draws a stand-in. */
import { useContext, useEffect, useState, type ReactNode } from 'react';
import { CalendarClock, ChartNoAxesColumn, HandCoins, Megaphone, QrCode, Smartphone, SquareArrowOutUpRight, type LucideIcon } from 'lucide-react';
import { api } from '../api';
import { withBase } from '../base';
import { OS_ORIGIN } from '../embed';
import { formatDayLong, formatStamp } from '../dates';
import { formatTime, positionAt, slotsFor, todayInZone } from '../prayerTimes';
import { useMinuteTick, type Timetable } from '../Today';
import { Note } from '../ui';
import { raisedText, type AppealsData } from './Appeals';
import { Card } from './Card';
import { Returned } from './frame';
import type { Breakdown } from './Insights';
import type { Push, PushStatus } from './Notifications';
import { OsFix } from './osLink';
import { PageLink, type SectionId } from './Shell';
import type { TimetableStatus } from './Timetable';
import { VisitsChart } from './VisitsChart';

/** What was asked for: not here yet, not to be had, or the thing itself. */
type Asked<T> = T | null | 'failed';

const TIMES = '/api/public/timetable';

export function Overview({ open, timetable, push, publicUrl, setup }: { open: boolean; publicUrl: string; timetable: TimetableStatus; push: Push; setup: ReactNode }): JSX.Element {
  const [visits, setVisits] = useState<Asked<Breakdown>>(null);
  const [appeals, setAppeals] = useState<Asked<AppealsData>>(null);
  const [times, setTimes] = useState<Asked<Timetable>>(null);
  const loadPush = push.load;
  const returned = useContext(Returned);

  // Each time the page is opened, because the other pages change these.
  useEffect(() => {
    if (!open) return;
    void loadPush();
    void api.get<Breakdown>('/api/admin/analytics').then((r) => setVisits(r.ok ? r.data : 'failed'));
    void api.get<AppealsData>('/api/admin/campaigns').then((r) => setAppeals(r.ok ? r.data : 'failed'));
    // The browser may reuse this answer for a minute, which is how a timetable chosen a moment ago
    // showed as empty. `reload` replaces the kept copy before it is read.
    void fetch(withBase(TIMES), { cache: 'reload' })
      .catch(() => undefined)
      .then(() => api.get<Timetable>(TIMES))
      // A copy the service worker kept may be old, and nothing here may pass one off as today's.
      .then((r) => setTimes(r.ok ? { ...r.data, stale: r.data.stale || r.meta.fromCache } : 'failed'));
  }, [open, loadPush, timetable.id, timetable.at, returned]);

  const known = <T,>(a: Asked<T>): T | null => (a === 'failed' ? null : a);
  const showing = known(appeals)?.items.filter((c) => c.canShow);
  const total = known(visits)?.total;
  const phones = push.status?.subscribers;

  return (
    <>
      {setup}
      {timetable.problem && (
        <Card title="Prayer timetable" badge={<span className="badge badge--warn">Needs attention</span>}>
          <p className="card-body">
            {timetable.problem.message} <OsFix code={timetable.problem.code} app="display" timetable={timetable.id} />
          </p>
          <div className="card-actions">
            <PageLink to="times" className="btn">
              Open prayer times
            </PageLink>
          </div>
        </Card>
      )}

      <ul className="kpis">
        <Figure to="reminders" Icon={Smartphone} n={phones} label={phones === 1 ? 'phone signed up' : 'phones signed up'} />
        <Figure to="share" Icon={ChartNoAxesColumn} n={total} label={`daily ${total === 1 ? 'visit' : 'visits'}, last ${known(visits)?.windowDays ?? 30} days`} />
        <Figure to="times" Icon={CalendarClock} n={timetable.days} label={timetable.days === 1 ? 'day of times loaded' : 'days of times loaded'} />
        <Figure to="appeals" Icon={HandCoins} n={showing?.length} label={showing?.length === 1 ? 'appeal showing' : 'appeals showing'} />
      </ul>

      <Card title="Daily visits" sub="Each browser counts once a day. Nobody is identified.">
        {ready(visits, (v) => (
          <VisitsChart perDay={v.perDay} />
        ))}
      </Card>

      <div className="c-dash">
        <Card title="Today’s prayer times">
          {timetable.id ? (
            ready(times, (t) => <TodayTimes times={t} />)
          ) : (
            <p className="card-body">No timetable has been chosen yet, so the app has no times to show.</p>
          )}
          <Foot to="times" link="Prayer times">
            {timetable.days === 1 ? '1 day' : `${timetable.days} days`} of times loaded
          </Foot>
        </Card>

        <div className="c-dash__side">
          <Card title="Quick actions">
            <div className="card-actions">
              <PageLink to="notices" className="btn btn--primary">
                <Megaphone size={15} aria-hidden="true" /> New announcement
              </PageLink>
              <PageLink to="share" className="btn">
                <QrCode size={15} aria-hidden="true" /> Share &amp; poster
              </PageLink>
              {/* In the dashboard's page this address is the dashboard's own port for us, so only the
                  real one will do, and there is none until the app is shared. */}
              {(!OS_ORIGIN || publicUrl) && (
                <a className="btn" {...(OS_ORIGIN ? { href: publicUrl, target: '_blank', rel: 'noopener noreferrer' } : { href: withBase('/') })}>
                  <SquareArrowOutUpRight size={15} aria-hidden="true" /> Open the public app
                </a>
              )}
            </div>
          </Card>

          <Card title="Recent announcements">
            {ready(push.status ?? (push.error ? 'failed' : null), ({ recent }) =>
              recent.length === 0 ? <p className="card-body">Nothing here yet. Announcements you send are listed here.</p> : <Recent recent={recent} />,
            )}
            <Foot to="notices" link="Announcements" />
          </Card>

          <Card title="Appeals showing">
            {ready(appeals, () =>
              showing?.length ? (
                <ul className="c-mini">
                  {showing.map((c) => (
                    <li key={c.id || c.url}>
                      <PageLink to="appeals" query={c.id && `?focus=${encodeURIComponent(c.id)}`} className="c-mini__name">
                        <bdi>{c.title}</bdi>
                      </PageLink>
                      {raisedText(c) && <span className="c-mini__more tnum">{raisedText(c)}</span>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="card-body">No appeals are showing in the app.</p>
              ),
            )}
            <Foot to="appeals" link="Appeals" />
          </Card>
        </div>
      </div>
    </>
  );
}

function ready<T>(asked: Asked<T>, draw: (value: T) => ReactNode): ReactNode {
  if (asked === null) return <span className="spinner" />;
  if (asked === 'failed') return <p className="form-error">This couldn&rsquo;t be loaded. Open the page again to retry.</p>;
  return draw(asked as T);
}

/** A dash until the number is known: a nought would be a claim. */
function Figure({ to, Icon, n, label }: { to: SectionId; Icon: LucideIcon; n: number | undefined; label: string }): JSX.Element {
  return (
    <li>
      <PageLink to={to} className="kpi">
        <span className="kpi__icon">
          <Icon size={18} strokeWidth={1.6} aria-hidden="true" />
        </span>
        <span className="kpi__n tnum">{n?.toLocaleString() ?? '–'}</span>
        <span className="kpi__label">{label}</span>
      </PageLink>
    </li>
  );
}

function Foot({ to, link, children }: { to: SectionId; link: string; children?: ReactNode }): JSX.Element {
  return (
    <p className="c-foot">
      <span>{children}</span>
      <PageLink to={to} className="text-link">
        {link}
      </PageLink>
    </p>
  );
}

/** Today's row of the timetable the app holds, in the masjid's own zone. Exactly what Display sent. */
export function TodayTimes({ times }: { times: Timetable }): JSX.Element {
  const now = useMinuteTick();
  const { masjid, days } = times;
  const date = masjid && todayInZone(now, masjid.timezone);
  const day = days.find((d) => d.date === date);
  if (!masjid || !date || !day) return <p className="card-body">There are no times for today yet.</p>;
  const { next } = positionAt(days, masjid.timezone, now);
  const time = (hhmm: string | null) => (hhmm ? formatTime(hhmm, masjid.hourCycle, masjid.language) : '–');
  return (
    <>
      <p className="card-body">
        {formatDayLong(day.date, masjid.language)}
        {day.hijri.label && <> · <bdi>{day.hijri.label}</bdi></>}
      </p>
      {times.stale && <Note tone="warn">These may be out of date. They were last read {formatStamp(times.at)}.</Note>}
      <table className="c-times tnum">
        <thead>
          <tr>
            <th scope="col">Prayer</th>
            <th scope="col">Adhan</th>
            <th scope="col">Iqamah</th>
          </tr>
        </thead>
        <tbody>
          {slotsFor(day).map((slot, i) => {
            const isNext = next?.date === day.date && next.slot.key === slot.key && next.slot.label === slot.label;
            return (
              <tr key={i} className={isNext ? 'is-next' : undefined}>
                <th scope="row">
                  {slot.label} {isNext && <span className="badge badge--next">Next</span>}
                </th>
                <td>{time(slot.adhan)}</td>
                <td>{time(slot.iqamah)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

function Recent({ recent }: { recent: PushStatus['recent'] }): JSX.Element {
  return (
    <ul className="c-mini">
      {recent.map((r) => (
        <li key={r.at}>
          <span className="c-mini__name">
            <bdi>{r.text}</bdi>
          </span>
          <span className="c-mini__more tnum">
            {formatStamp(r.at)} · reached {r.sent} of {r.audience} {r.audience === 1 ? 'phone' : 'phones'}
          </span>
        </li>
      ))}
    </ul>
  );
}
