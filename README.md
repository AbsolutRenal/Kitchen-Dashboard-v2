# Kitchen Dashboard V2

Full-screen touch web app for a Raspberry Pi 4 with a 800×480 screen, on the
kitchen wall: search, save and reopen recipes, and control Spotify. V2 is a
rewrite of V1, keeping its design, its behaviour rules (C1 to C21) and its
configuration (`.env` names, port 5000, Spotify redirect URI
`http://127.0.0.1:5000/api/spotify/callback`, `data/`, Pi paths and services).

UI text is in French; code and docs are in English.

## Status

Step 1 of 6: **risk prototypes**. See `docs/prototypes.md`.

| Step | State |
|---|---|
| 1. Risk prototypes: recipes shown as text inside the dashboard, real Spotify sound on the Pi | Prototypes ready, automated checks pass, waiting for the Pi test |
| 2. Standalone 800×480 HTML mockup of every screen, validated by the user | Not started |
| 3. Foundation: backend, favourites, navigation, keyboard, bubble + mini player, behaviour tests | Not started |
| 4. Full Spotify (incl. search), local recipes, AI suggestions, timers | Not started |
| 5. Kiosk install, fixed deploy hook, V1 → V2 migration script, tested on the Pi | Not started |
| 6. Leap Motion | Later |

## Layout

```
docs/
  decisions/        architecture decisions (ADR-001 recipes from the web, ADR-002 Spotify audio)
  prototypes.md     how to run the prototypes on the Pi + checklists
prototypes/         throwaway step-1 code (server, recipe extraction, tests)
ISSUES.md           bugs and open risks
```

## Reference

The full V1 documentation (spec for this V2) is kept outside the repository,
in the project's `Docs/` folder.
