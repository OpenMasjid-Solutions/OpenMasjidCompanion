// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * Per-browser presentation preferences (theme, wallpaper, accent), persisted in
 * localStorage and applied live.
 *
 * This is NOT masjid configuration. It mirrors how OpenMasjidOS treats appearance, so the
 * app follows the viewer's own light/dark setting and, when the admin opens it from the
 * dashboard, inherits the dashboard's look through the Fabric.
 *
 * The `#omos=…` fragment is ATTACKER-CRAFTABLE presentation input — anyone can put one on
 * a link to this app. We read theme, wallpaper and accent from it and nothing else, and
 * nothing read from it is ever used for a decision that matters.
 *
 * A note on who sees this. The admin gets the dashboard's look; a MUSALLI on their own
 * phone does not, and should not — they never opened it from a dashboard, and the masjid's
 * chosen wallpaper is not the right thing to hand a stranger's lock screen. The musalli
 * page defaults to following their phone's own light/dark setting, which is what "dark
 * room at Fajr" actually means in practice.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { api } from './api';
import { OS_ORIGIN } from './embed';
import type { SkyMode } from './periodTheme';
import { isAsr, isMethod, type AsrRule, type MethodId } from './calc';

export interface Prefs {
  theme: 'system' | 'dark' | 'light';
  /**
   * The MUSALLI page's own light/dark choice, which is a different question from `theme`.
   *
   * `theme` is the family's setting: dark unless OpenMasjidOS says otherwise, and the admin panel obeys it. The
   * musalli page does not — it themes itself by the time of day (docs/DESIGN_LANGUAGE.md), so
   * "follow my phone" is not one of the answers on offer there. This is the reader's say over
   * that: keep the day, or hold one polarity. Never sent anywhere, never inherited from the
   * dashboard, and deliberately absent from `appearancePatch` for that reason.
   */
  sky: SkyMode;
  /**
   * The small buzz on a tap, a swipe, and when the Qibla lines up.
   *
   * On by default, and offered as a switch only where there is a vibrator to switch off — on an
   * iPhone the whole feature is inert (see haptics.ts) and a control for it would be a lie. The
   * PHONE's own vibration setting still wins over this one and is not readable from here, which
   * is right: somebody who silenced their handset has already answered.
   */
  haptics: boolean;
  /**
   * How the "Near me" tab calculates on THIS phone. '' means "follow the masjid" — the method
   * and Asr rule the admin chose — and is the default, so somebody standing beside the masjid
   * sees calculated times that agree with how it reckons. Only someone who wants otherwise
   * picks one. Per-browser, never sent anywhere.
   */
  calcMethod: '' | MethodId;
  calcAsr: '' | AsrRule;
  /** Which tab the app opens on (Hasan, 2026-12-11): Near me by default, or the masjid's own
   *  times. Only matters over the tunnel — on the LAN there is no Near me to choose. */
  startTab: 'near' | 'masjid';
  wallpaper: string;
  /** Optional custom wallpaper image URL — overrides the preset when set. */
  wallpaperImage: string;
  /** Accent colour id — matches the dashboard's accent when opened from it. */
  accent: string;
  /** Mirror OpenMasjidOS's appearance live (only ever true after an `#omos=` hand-off). */
  followOmos: boolean;
}

/**
 * Did OpenMasjidOS itself open this app?
 *
 * The dashboard's "Open" appends `#omos=…` — and only for apps that declared the Fabric, which
 * this one does. So the fragment is a reliable signal that the person arriving is the ADMIN
 * coming from their dashboard, rather than a musalli who scanned a QR code. It is what lets the
 * app land them on the panel instead of the prayer times.
 *
 * Captured at module load and not a moment later: `hydrate()` deliberately strips the fragment
 * off the URL once it has read the appearance out of it, so anything asking afterwards would
 * always see a clean URL and conclude nobody came from the dashboard.
 *
 * The platform cannot be asked to open a different path — its `openApp` always opens the app's
 * root — so noticing this ourselves is the only way to do it.
 */
export const OPENED_FROM_DASHBOARD = typeof location !== 'undefined' && /(?:^|[#&])omos=/.test(location.hash);

/** The fragment itself, kept for the admin panel (admin/look.ts), which loads after it is cleared. */
export const LAUNCH_HASH = typeof location === 'undefined' ? '' : location.hash;

declare global {
  interface Window {
    /** The dashboard's look, written into the admin page by our server (basePath.ts). */
    __OMOS_LOOK__?: OmosAppearance;
  }
}

const KEY = 'omc-prefs';
const DEFAULTS: Prefs = { theme: 'dark', sky: 'period', haptics: true, calcMethod: '', calcAsr: '', startTab: 'near', wallpaper: 'none', wallpaperImage: '', accent: 'cyan', followOmos: false };

/** Accent palette — mirrors OpenMasjidOS so the app matches the dashboard's accent.
 *  cyan is the tokens' built-in primary, so selecting it just clears the overrides. */
/**
 * The five accents OpenMasjidOS offers.
 *
 * **`onPrimary` is not optional and never was.** A filled button takes its ink from
 * `--color-on-primary`, and the stylesheet picks that for the THEME — white on the light theme,
 * because light's own primary is a deep blue. Swap in a bright accent without its ink and every
 * filled button becomes white-on-bright: gold measured **1.67:1**, which is not a near miss, it
 * is unreadable, and one of those buttons deletes things. `accentVars` below makes the pairing
 * structural rather than remembered.
 */
export interface Accent {
  primary: string;
  hover: string;
  subtle: string;
  /** Ink chosen FOR this fill, not for the theme. Measured >= 4.5:1 by accents.test.ts. */
  onPrimary: string;
}

export const ACCENTS: Record<string, Accent> = {
  cyan: { primary: '#22D3EE', hover: '#67E8F9', subtle: 'rgba(34,211,238,0.12)', onPrimary: '#00131C' },
  teal: { primary: '#2DD4BF', hover: '#5EEAD4', subtle: 'rgba(45,212,191,0.12)', onPrimary: '#00201B' },
  sky: { primary: '#38BDF8', hover: '#7DD3FC', subtle: 'rgba(56,189,248,0.12)', onPrimary: '#001B2E' },
  violet: { primary: '#A78BFA', hover: '#C4B5FD', subtle: 'rgba(167,139,250,0.14)', onPrimary: '#190B3D' },
  gold: { primary: '#FBBF24', hover: '#FCD34D', subtle: 'rgba(251,191,36,0.14)', onPrimary: '#2B1B00' },
};

/** Every property an accent owns. The removal path walks THIS list, so a property can never
 *  outlive the accent that set it — above all the ink outliving the fill it was chosen for. */
export const ACCENT_PROPS = [
  '--color-primary',
  '--color-primary-hover',
  '--color-primary-subtle',
  '--color-btn',
  '--color-btn-hover',
  '--color-on-primary',
] as const;

/**
 * What an accent sets, or null for "leave the stylesheet alone".
 *
 * Pure, so the pairing can be MEASURED without a browser. A contrast failure here is invisible
 * to anyone not looking at that one accent in that one theme, which is why it survived this long.
 *
 * Cyan returns null deliberately: it IS the stylesheet default, and on the light theme the
 * stylesheet pairs a deep blue (#0369A1) with white at 5.93:1. Overriding that with raw cyan
 * would be a downgrade, not a no-op.
 */
export function accentVars(id: string): Record<string, string> | null {
  const a = ACCENTS[id];
  if (!a || id === 'cyan') return null;
  return {
    '--color-primary': a.primary,
    '--color-primary-hover': a.hover,
    '--color-primary-subtle': a.subtle,
    '--color-btn': a.primary,
    '--color-btn-hover': a.hover,
    '--color-on-primary': a.onPrimary,
  };
}

export function applyAccent(id: string): void {
  const el = document.documentElement;
  const vars = accentVars(id);
  // Cleared first, unconditionally. Switching between two accents must not leave a property
  // behind from the previous one, and a half-applied accent IS the white-on-gold bug.
  for (const p of ACCENT_PROPS) el.style.removeProperty(p);
  if (!vars) return;
  for (const [prop, value] of Object.entries(vars)) el.style.setProperty(prop, value);
}

/** No wallpaper, which is the default, and the nine an OpenMasjidOS from before it dropped them
 *  still offers, so an inherited choice resolves to the same
 *  scene here. The ids are the contract; the labels are for the admin's own picker. */
export const WALLPAPERS: Record<string, { label: string }> = {
  none: { label: 'None' },
  aurora: { label: 'Aurora' },
  ocean: { label: 'Ocean' },
  twilight: { label: 'Twilight' },
  berry: { label: 'Berry' },
  sunset: { label: 'Sunset' },
  ember: { label: 'Ember' },
  forest: { label: 'Forest' },
  night: { label: 'Night' },
  graphite: { label: 'Graphite' },
};

export function resolveTheme(theme: Prefs['theme']): 'dark' | 'light' {
  if (theme === 'system') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return theme;
}

/**
 * An override that outranks the reader's own light/dark setting.
 *
 * The MUSALLI page themes itself by the time of day — Fajr is dark, Duha is light — so on that
 * surface the period decides and the browser preference does not apply. The admin panel has no
 * override and follows the preference as normal.
 *
 * Held here rather than written straight onto the element, because `applyTheme` is called from
 * three places (hydrate, a prefs patch, and the live `prefers-color-scheme` listener) and any
 * one of them would otherwise silently undo the override a moment later.
 */
let themeOverride: 'light' | 'dark' | null = null;

export function setThemeOverride(theme: 'light' | 'dark' | null): void {
  if (themeOverride === theme) return;
  themeOverride = theme;
  applyTheme(state.theme);
}

export function applyTheme(theme: Prefs['theme']): void {
  document.documentElement.setAttribute('data-theme', themeOverride ?? resolveTheme(theme));
}

export function applyWallpaper(id: string): void {
  document.documentElement.setAttribute('data-wallpaper', WALLPAPERS[id] ? id : 'none');
}

const THEME_VALUES = ['system', 'dark', 'light'] as const;
function normTheme(v: unknown): Prefs['theme'] {
  return (THEME_VALUES as readonly string[]).includes(String(v)) ? (v as Prefs['theme']) : 'system';
}

/** localStorage is a string somebody can edit. A value this does not recognise — including one
 *  written by a newer build and then rolled back — falls to the design's own default. */
const SKY_VALUES = ['period', 'dark', 'light'] as const;
export function normSky(v: unknown): SkyMode {
  return (SKY_VALUES as readonly string[]).includes(String(v)) ? (v as SkyMode) : 'period';
}

/** Appearance handed over by OpenMasjidOS. Presentation only — never identity. */
export interface OmosAppearance {
  theme?: string;
  wallpaper?: string;
  wallpaperImage?: string;
  accent?: string;
  lang?: string;
}

export function appearancePatch(p: OmosAppearance): Partial<Prefs> {
  const out: Partial<Prefs> = {};
  if (p.theme != null) out.theme = normTheme(p.theme);
  if (typeof p.accent === 'string') out.accent = p.accent;
  // An empty answer is a dashboard that could not be asked, and changes nothing. A real one that
  // names no wallpaper has none, and then an image saved earlier goes too.
  if (Object.keys(p).length === 0) return out;
  out.wallpaper = (typeof p.wallpaper === 'string' && p.wallpaper) || 'none';
  // wallpaperImage comes from the attacker-craftable fragment. Stored as-is; the scene
  // SANITISES it before it reaches a CSS url(...) — see safeImageUrl below.
  if (out.wallpaper === 'none') out.wallpaperImage = '';
  else if (typeof p.wallpaperImage === 'string') out.wallpaperImage = p.wallpaperImage;
  return out;
}

/**
 * A background-image URL that is safe to interpolate into `url(...)`.
 *
 * Two separate problems, both real: the value arrives from a URL fragment anybody can
 * craft, and it lands inside a CSS function where a quote or a backslash escapes the
 * context. So: http(s) or a data:image only, and no character that could terminate the
 * url() token. Anything else becomes '' and the preset scene is used instead.
 */
export function safeImageUrl(raw: string): string {
  const v = (raw ?? '').trim();
  if (!v) return '';
  if (/["'\\()\s]/.test(v)) return '';
  if (/^data:image\/(png|jpe?g|gif|webp|avif|svg\+xml);/i.test(v)) return v;
  if (/^https?:\/\//i.test(v)) return v;
  return '';
}

/** Read the `#omos=…` appearance fragment OpenMasjidOS adds when it opens us (base64url
 *  JSON). Applied once, then cleared so a refresh or a shared link does not carry it around.
 *  Only our part of the hash goes; the path and query are where a jump link points. */
function readOmosFragment(): OmosAppearance | null {
  const m = location.hash.match(/omos=([^&]+)/);
  if (!m) return null;
  try {
    let b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
    b64 += '='.repeat((4 - (b64.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const p = JSON.parse(new TextDecoder().decode(bytes)) as OmosAppearance;
    const rest = location.hash.slice(1).split('&').filter((part) => !part.startsWith('omos=')).join('&');
    history.replaceState(null, '', location.pathname + location.search + (rest && `#${rest}`));
    return p;
  } catch {
    return null;
  }
}

/** Nothing in this app sets "system", so one that did not come from the dashboard is an old default.
 *  index.html repeats this rule for the first paint. */
export function storedTheme(p: { theme?: unknown; followOmos?: unknown }): Prefs['theme'] {
  if (p.theme === 'light' || (p.theme === 'system' && p.followOmos === true)) return p.theme;
  return 'dark';
}

function load(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const stored = JSON.parse(raw) as Partial<Prefs>;
    return {
      ...DEFAULTS,
      ...stored,
      theme: storedTheme(stored),
      // Only the dashboard ever chooses one, so without it this is an old default.
      ...(stored.followOmos === true ? {} : { wallpaper: 'none', wallpaperImage: '' }),
      sky: normSky(stored.sky),
      haptics: stored.haptics !== false,
      // A method a later build dropped falls back to the masjid's rather than breaking the tab.
      calcMethod: isMethod(stored.calcMethod) ? stored.calcMethod : '',
      calcAsr: isAsr(stored.calcAsr) ? stored.calcAsr : '',
      startTab: stored.startTab === 'masjid' ? 'masjid' : 'near',
    };
  } catch {
    return { ...DEFAULTS };
  }
}

let state: Prefs = load();
const listeners = new Set<() => void>();
/** The look came with the admin page, not from a dashboard hand-off: worn on this page and never
 *  saved, so a musalli who typed /admin does not keep the masjid's wallpaper. */
let borrowed = false;

function persist() {
  if (borrowed) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* private browsing — it just will not persist */
  }
}

export const prefsStore = {
  get: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  patch(part: Partial<Prefs>) {
    state = { ...state, ...part };
    persist();
    if (part.theme !== undefined) applyTheme(state.theme);
    if (part.wallpaper !== undefined) applyWallpaper(state.wallpaper);
    if (part.accent !== undefined) applyAccent(state.accent);
    for (const l of listeners) l();
  },
  /** Apply persisted prefs on first load, adopt any OpenMasjidOS hand-off, and follow the
   *  phone's own light/dark setting live. */
  hydrate() {
    const omos = readOmosFragment();
    const look = omos ?? window.__OMOS_LOOK__;
    if (look) {
      // Opened from the dashboard, or straight at the admin page → its look, and follow it.
      borrowed = !omos && !state.followOmos;
      state = { ...state, ...appearancePatch(look), followOmos: true };
      persist();
    }
    applyTheme(state.theme);
    applyWallpaper(state.wallpaper);
    applyAccent(state.accent);
    window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
      if (state.theme === 'system') applyTheme('system');
    });
  },
};

export function usePrefs(): Prefs {
  return useSyncExternalStore(prefsStore.subscribe, prefsStore.get, prefsStore.get);
}


/**
 * Follow OpenMasjidOS's appearance live, through our own server's relay.
 *
 * The relay is not an indirection for its own sake (CLAUDE.md §6.2): our page is HTTPS behind
 * the tunnel and the platform is plain HTTP on the LAN, so a direct fetch from here is mixed
 * content and the browser blocks it.
 *
 * Only ever active after an `#omos=` hand-off, which in practice means the admin who opened
 * this from their dashboard, or on the admin page itself. A musalli never opened a dashboard and should not inherit the
 * masjid's wallpaper onto their own phone.
 */
export function useAppearanceSync(): void {
  const { followOmos } = usePrefs();
  useEffect(() => {
    if (!followOmos || OS_ORIGIN) return; // in the dashboard's page it tells us itself, sooner
    let alive = true;
    const pull = async () => {
      const r = await api.get<OmosAppearance>('/api/public/appearance');
      if (!alive || !r.ok) return; // the core being down is not an error worth showing anyone
      const patch = appearancePatch(r.data);
      // Only write when something actually moved. Without this the store notifies every
      // subscriber twice a minute for ever, re-rendering a panel that has not changed.
      const now = prefsStore.get();
      const changed = (Object.keys(patch) as (keyof Prefs)[]).some((k) => patch[k] !== now[k]);
      if (changed) prefsStore.patch(patch);
    };
    void pull();
    const id = setInterval(pull, 30_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [followOmos]);
}
