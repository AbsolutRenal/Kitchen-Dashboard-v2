# Issues

Tracked by hand at the user's request (rule C20). One entry per bug or open
risk; close it with the commit and the test that proves the fix.

## Open

### RISK-001 Third-party recipe sites cannot be framed
- From V1: the iframe webview is blocked by `X-Frame-Options` on Google,
  Marmiton, 750g.
- V2 direction (user's choice): no webview at all. The Pi searches Marmiton /
  750g and extracts the recipe (schema.org data), the dashboard shows it as
  text (ADR-001). Automated tests pass on real saved pages; **needs
  `check-sites.py` and checklist P1 on the Pi against the live sites**.

### RISK-002 Spotify sound on the Pi never confirmed
- From V1: Web Playback SDK needs Widevine; never heard on the Pi.
- V2 direction: test P2 on the Pi. Keep the in-page SDK if sound works,
  otherwise librespot/Raspotify + Web API (ADR-002).

### BUG-001 Tapping the music bubble opens the Music tab
- From V1, reported three times. V2 must fix it by design (bubble is a real
  `<button>`, separated from the tab pill) **and** prove it with an automated
  touch test at 800×480. Not started: belongs to step 3 (foundation).

## Closed

(none yet)
