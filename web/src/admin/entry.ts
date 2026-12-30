// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/** What App.tsx loads for /admin. The stylesheets are pulled in here and not in Admin.tsx, so they
 *  travel with the admin panel only and the tests can still import the panel itself. */
import '@fontsource-variable/inter';
import './admin.css';

export { default } from './Admin';
