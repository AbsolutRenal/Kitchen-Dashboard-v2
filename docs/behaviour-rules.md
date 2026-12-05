# Behaviour rules (V1 doc, section 6) and where they are tested

Tests: `tests/e2e/behaviour.test.mjs` (Chromium, 800×480, touch events).

| Rule | Requirement | Covered by |
|---|---|---|
| C1 | No lyrics | not implemented on purpose |
| C2 | 3 tabs, search on the home screen pushes a page with Retour | « C2/C3 … », « search → results → recipe … » |
| C3 | Tab bar visible on every tab, hidden by pushed pages | « C2/C3 … », « search → results … » |
| C4 | Music controls everywhere, no music search in the widget | mini player has only prev / play / next (no shuffle: « Aléatoire … » test) |
| C5 | Virtual keyboard, closes on validation, never hides the field | four « C5 » tests |
| C6 | App keyboard in the app; system keyboard on third-party pages | no third-party pages any more (ADR-001) |
| C7 | Saved recipe reopens | « Recettes tab … reopens from the database » (now as text, offline) |
| C8 | 800×480 design | « everything fits 800×480 » |
| C9 | Round bubble, wave, pause state, only when music known | « C9/C16 … » |
| C10 | Bubble unfolds the mini player in place | « C10/C13/C14 … », « C10: mini player shows … » |
| C11 | Close on outside tap | « C11 … » |
| C12 | iOS widget style card | visual (see screenshots) |
| C13/C14 | No blur, nothing behind moves or darkens | « C10/C13/C14 … » (pixel comparison) |
| C15 | Silent close after 10 s, inner tap restarts | « C15 … » (fake clock) |
| C16 | Bubble visible as soon as a track is known; demo mode | « C9/C16 … », `--demo` / `?demo=1` |
| C17 / BUG-001 | Bubble tap never opens the Music tab | « BUG-001 … » (30 taps incl. edges, on every tab) |
| C18 | Redirect URI on 127.0.0.1 | `.env.example`, login link shown only on 127.0.0.1 |
| C19 | Mountain photo + 25 % veil | `#bg` + `src/frontend/assets/background.jpg` |
| C20 | ISSUES.md kept up to date | `ISSUES.md` |
| C21 | Docs aligned with the code | this folder, README, INSTALL |
| M1 | Music list: Playlists / Albums / Artistes / Titres; empty search = mine, text = Spotify search of that kind | « Music tab: Albums, Artistes, Titres chips … », « search by kind … » |
| M2 | Tapping a playlist / album / artist opens its tracks, never plays | « Mes playlists by default; tapping a playlist opens … » |
| M3 | Only a tapped track plays, inside the playlist / album it was tapped in | « a tapped track plays inside the playlist … » |
| M4 | ▶ Lecture (in order) and ⤮ Aléatoire (shuffled) on a playlist / album / artist | « … Lecture plays it in order », « Aléatoire starts the playlist shuffled … » |
| R1 | A recipe link typed in the home search opens it (sites not searched, e.g. Journal des Femmes) | « a recipe link typed in the home search … » |
