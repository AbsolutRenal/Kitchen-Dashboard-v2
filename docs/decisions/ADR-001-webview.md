# ADR-001: How third-party recipe sites are shown ("webview")

Status: **proposed**, prototype ready, waiting for validation on the Pi.

## Problem

In V1 the webview was an `<iframe>`. Google, Marmiton and 750g send
`X-Frame-Options` / `frame-ancestors`, so the core recipe feature never worked
in a browser. V2 needs a way to open any recipe site full screen with a
52 px bar on top: **← Retour**, the URL, **★ Sauvegarder**.

## Options considered

| Option | For | Against |
|---|---|---|
| A. Chromium extension in the kiosk | Keeps the system Chromium of Raspberry Pi OS, which is the build that gets Widevine (`libwidevinecdm0`), so Spotify keeps working. No new runtime. A few dozen lines of JS. | The site is a real top-level page, so the app is unloaded while a site is open; the app must restore its state on return. Fixed headers of some sites need a nudge. |
| B. Electron (`<webview>` / `WebContentsView`) | Full control, the app stays loaded under the site. | Heavier on a Pi 4. Widevine in Electron needs the castlabs fork, and Widevine for Linux ARM64 outside Raspberry Pi's own Chromium package is not something we can count on: it would put the Spotify risk back on the table. New packaging and update story. |
| C. Server-side proxy that strips the headers | Keeps an iframe. | Breaks logins, cookies, consent banners and scripts of real sites; fragile and legally grey. |

## Decision (proposed)

**Option A.** The dashboard navigates the tab to the site (`location.href`),
and an unpacked Manifest V3 extension, loaded with `--load-extension`, injects
the bar on every page that is not the dashboard.

Details proven by the prototype (`prototypes/extension/`):

- The bar lives in a Shadow DOM, so site CSS cannot break it.
- `html { margin-top: 52px }` pushes the page down; fixed or sticky elements
  stuck to the top are moved down by 52 px.
- ★ Sauvegarder reads `og:title`, `og:image`, `og:site_name` and sends them to
  the extension service worker, which POSTs to `/api/favourites`. The page's
  CSP and CORS do not apply there.
- `target="_blank"` links and `window.open` are folded back into the single
  tab (the kiosk has no tab bar).
- ← Retour loads the dashboard again; the dashboard remembers its last screen
  in `sessionStorage` and reopens it.
- `--load-extension` was removed from *Google Chrome branded* builds only
  (Chrome 137). Raspberry Pi OS ships Chromium, where it still works; we also
  pass `--disable-features=DisableLoadExtensionCommandLineSwitch` as a guard.

## Consequences

- Every screen of the V2 app must be restorable from `sessionStorage`
  (active tab, scroll position, filter text). Spotify playback is not affected
  by leaving the page *only if* sound does not come from the page itself: see
  ADR-002, this is the key question to answer on the Pi.
- The on-screen keyboard on third-party pages is the system one (squeekboard),
  as in V1 (rule C6).

## To confirm on the Pi

See `docs/prototypes.md`, checklist P1.
