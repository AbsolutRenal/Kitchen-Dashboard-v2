# Issues

Tracked by hand at the user's request (rule C20). One entry per bug or open
risk; close it with the commit and the test that proves the fix.

## Open

### RISK-001 Third-party recipe sites cannot be framed
- From V1: the iframe webview is blocked by `X-Frame-Options` on Google,
  Marmiton, 750g.
- V2 direction: Chromium extension bar (ADR-001). Prototype passes automated
  tests on a fake site; **needs checklist P1 on the Pi with real sites**.

### RISK-002 Spotify sound on the Pi never confirmed
- From V1: Web Playback SDK needs Widevine; never heard on the Pi.
- New finding: with ADR-001, an in-page SDK stops the music whenever a recipe
  site is opened.
- V2 direction: test P2 on the Pi, then decide (ADR-002). Recommended:
  librespot/Raspotify + Web API.

### BUG-001 Tapping the music bubble opens the Music tab
- From V1, reported three times. V2 must fix it by design (bubble is a real
  `<button>`, separated from the tab pill) **and** prove it with an automated
  touch test at 800×480. Not started: belongs to step 3 (foundation).

## Closed

(none yet)
