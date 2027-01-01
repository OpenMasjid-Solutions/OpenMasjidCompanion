// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

import { createRoot } from 'react-dom/client';
import { App, dashboardLanding, routeOf } from './App';
import { Boundary } from './Boundary';
import { OPENED_FROM_DASHBOARD, prefsStore, setThemeOverride } from './prefs';
import { surfaceFor } from './periodTheme';
import { withBase } from './base';
import { OS_ORIGIN, adminPath } from './embed';
import './styles/index.css';

// An admin who pressed "Open" in their dashboard wants the settings, not the musalli page.
// Decided BEFORE the first render so they never see the wrong screen flash past, and with
// `replaceState` rather than a push so Back does not bounce them straight into it again.
// Shown in the dashboard's own page (embed.ts), there is only the admin panel.
// `routeOf` is what strips the tunnel prefix, so the decision below is made about the ROUTE
// rather than a raw pathname that still carries "/companion".
const landing = dashboardLanding(routeOf(location.pathname), OPENED_FROM_DASHBOARD);
if (OS_ORIGIN) history.replaceState(null, '', withBase(adminPath(location.pathname + location.search)) + location.hash);
else if (landing) history.replaceState(null, '', withBase(landing) + location.search + location.hash);

// Apply the persisted look and any OpenMasjidOS hand-off BEFORE the first render, so the
// app never flashes the wrong theme at somebody in a dark prayer hall.
// The musalli's pages take their surface from the time of day, not from the dashboard's theme.
if (routeOf(location.pathname) !== '/admin') setThemeOverride(surfaceFor(null, prefsStore.get().sky).surface);
prefsStore.hydrate();

createRoot(document.getElementById('root')!).render(
  // A component that throws unmounts the whole tree and leaves a white screen — on an installed
  // PWA, without even an address bar to reload from. See Boundary.tsx.
  <Boundary>
    <App />
  </Boundary>,
);
