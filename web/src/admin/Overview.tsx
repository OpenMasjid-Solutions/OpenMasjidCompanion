// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/** The first page: what still needs doing, and four figures that say how the app is getting on. */
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api';
import type { AppealsData } from './Appeals';
import { Card } from './Card';
import type { Push } from './Notifications';
import { OsFix } from './osLink';
import { PageLink, type SectionId } from './Shell';
import type { TimetableStatus } from './Timetable';

export function Overview({ open, timetable, push, setup }: { open: boolean; timetable: TimetableStatus; push: Push; setup: ReactNode }): JSX.Element {
  const [visits, setVisits] = useState<{ total: number; windowDays: number } | null>(null);
  const [appeals, setAppeals] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  // Each time the page is opened, because the other pages change these.
  useEffect(() => {
    if (!open) return;
    void Promise.all([
      api.get<{ total: number; windowDays: number }>('/api/admin/analytics'),
      api.get<AppealsData>('/api/admin/campaigns'),
    ]).then(([v, a]) => {
      if (v.ok) setVisits(v.data);
      if (a.ok) setAppeals(a.data.items.filter((c) => c.canShow).length);
      setFailed(!v.ok || !a.ok);
    });
  }, [open]);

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
        <Figure to="reminders" n={push.status?.subscribers} label={push.status?.subscribers === 1 ? 'phone signed up' : 'phones signed up'} />
        <Figure to="share" n={visits?.total} label={visits ? `daily ${visits.total === 1 ? 'visit' : 'visits'}, last ${visits.windowDays} days` : 'daily visits'} />
        <Figure to="times" n={timetable.days} label={timetable.days === 1 ? 'day of times loaded' : 'days of times loaded'} />
        <Figure to="appeals" n={appeals ?? undefined} label={appeals === 1 ? 'appeal showing' : 'appeals showing'} />
      </ul>
      {(failed || push.error) && <p className="form-error">Some of these figures couldn&rsquo;t be loaded. Open the page again to retry.</p>}
    </>
  );
}

/** A dash until the number is known: a nought would be a claim. */
function Figure({ to, n, label }: { to: SectionId; n: number | undefined; label: string }): JSX.Element {
  return (
    <li>
      <PageLink to={to} className="kpi">
        <span className="kpi__n">{n ?? '–'}</span>
        <span className="kpi__label">{label}</span>
      </PageLink>
    </li>
  );
}
