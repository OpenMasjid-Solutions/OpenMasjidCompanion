// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/** Visits for each day, as the server counted them (server/src/analytics.ts). A quiet day is a real 0
 *  with no bar. A day from before counting began is `null` and is never called a 0. */
import { useState } from 'react';
import type { Breakdown } from './Insights';

type Days = Breakdown['perDay'];

/** The top of the scale: a round number no less than `max`, and even, so half of it is whole. */
export function scaleTop(max: number): number {
  if (max <= 2) return 2;
  const p = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 4, 6, 8, 10].map((m) => m * p).find((top) => top >= max && top % 2 === 0)!;
}

/** The counters are kept by the day in UTC, so that is how the day is written. */
const dayName = (day: string): string => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric' });
const visits = (n: number): string => `${n.toLocaleString()} ${n === 1 ? 'visit' : 'visits'}`;

export function VisitsChart({ perDay }: { perDay: Days }): JSX.Element {
  const [over, setOver] = useState<number | null>(null);
  const counted = perDay.filter((d): d is { day: string; count: number } => d.count !== null);
  if (counted.length === 0) return <p className="card-body">Nothing counted yet. This fills in once people start scanning your poster.</p>;

  const top = scaleTop(Math.max(...counted.map((d) => d.count)));
  const busiest = counted.reduce((a, b) => (b.count > a.count ? b : a));
  const shown = over === null ? null : perDay[over];
  return (
    // Time runs left to right here in every language, as the bars do.
    <figure className="c-chart" dir="ltr">
      <figcaption className="c-chart__read tnum" dir="auto">
        {shown ? `${dayName(shown.day)}: ${shown.count === null ? 'not counted yet' : visits(shown.count)}` : busiest.count > 0 ? `Busiest day: ${dayName(busiest.day)}, ${visits(busiest.count)}` : 'No visits in this time'}
      </figcaption>
      <div className="c-chart__plot">
        <div className="c-chart__scale tnum" aria-hidden="true">
          {[top, top / 2, 0].map((n) => (
            <span key={n}>{n.toLocaleString()}</span>
          ))}
        </div>
        <svg viewBox={`0 0 ${perDay.length * 10} 100`} preserveAspectRatio="none" aria-hidden="true" onPointerLeave={() => setOver(null)}>
          {[0, 50, 100].map((y) => (
            <line key={y} x1="0" x2={perDay.length * 10} y1={y} y2={y} />
          ))}
          {perDay.map((d, i) => (
            <g key={d.day} className={i === over ? 'is-over' : undefined} onPointerEnter={() => setOver(i)} onPointerDown={() => setOver(i)}>
              <rect className="c-chart__day" x={i * 10} y="0" width="10" height="100" />
              {!!d.count && <rect className="c-chart__bar" x={i * 10 + 1.5} y={100 - (d.count / top) * 100} width="7" height={(d.count / top) * 100} />}
            </g>
          ))}
        </svg>
      </div>
      <div className="c-chart__days" aria-hidden="true">
        <span>{dayName(perDay[0].day)}</span>
        <span>{dayName(perDay[Math.floor(perDay.length / 2)].day)}</span>
        <span>Today</span>
      </div>
      {counted.length < perDay.length && <p className="hint" dir="auto">Counting began on {dayName(counted[0].day)}.</p>}
      <table className="sr-only">
        <caption>Visits each day</caption>
        <tbody>
          {counted.map((d) => (
            <tr key={d.day}>
              <th scope="row">{dayName(d.day)}</th>
              <td>{visits(d.count)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
