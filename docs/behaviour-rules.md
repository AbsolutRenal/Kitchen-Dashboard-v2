# Behaviour rules (V1 doc, section 6) and where they are tested

Tests: `tests/e2e/behaviour.test.mjs` (Chromium, 800×480, touch events).

| Rule | Requirement | Covered by |
|---|---|---|
| C1 | No lyrics | not implemented on purpose |
| C2/C3 | Replaced by the zen design (user's choice, Dec 2026): home in blocks, pushed screens with « ← » | « home in blocks … », « « ← » goes back … », « search → results → recipe … » |
| C4 | Music controls everywhere, no music search in the widget | home player block and strip: prev / play / next only (« player block … », « Aléatoire … ») |
| C18 | Dark from sunset to sunrise by itself; the home switch overrides it until the next sunrise / sunset; the whole interface follows, kept after a restart | « dark theme: automatic … » |
| C20 | A drag that starts on a picture scrolls; the browser never drags the image | « a drag that starts on a picture … » |
| C19 | Carnet filters never wider than the filter field (site name cut with « … », count always shown); the player strip always 250 px wide (over the list), whatever the song | « Carnet: a long site name … » |
| C5 | Virtual keyboard, closes on validation, never hides the field | four « C5 » tests |
| C6 | App keyboard in the app; system keyboard on third-party pages | no third-party pages any more (ADR-001) |
| C7 | Saved recipe reopens | « Recettes tab … reopens from the database » (now as text, offline) |
| C8 | 800×480 design | « every screen fits 800×480 » |
| C9–C17 | Bubble and mini player: removed with the zen redesign (player block on the home, strip elsewhere; BUG-001 cannot happen: no tab bar) | « player block on the home … » |
| C18 | Redirect URI on 127.0.0.1 | `.env.example`, login link shown only on 127.0.0.1 |
| C19 | Mountain photo + 25 % veil | replaced by the zen paper background (user's choice) |
| C20 | ISSUES.md kept up to date | `ISSUES.md` |
| C21 | Docs aligned with the code | this folder, README, INSTALL |
| M1 | Music list: Playlists / Albums / Artistes / Titres; empty search = mine, text = Spotify search of that kind | « Music tab: Albums, Artistes, Titres chips … », « search by kind … » |
| M5 | The device button lists the Spotify devices (this dashboard first, the playing one ticked); a tap moves the sound there | « music: the device list sends the sound … » |
| M6 | Chips: Playlists, Artistes, Albums, Titres | « chips in the order … » |
| M7 | Cover / ⤢ opens « En écoute » full screen, follows the song, ♥ like at the top right, no ✕: a tap off the controls closes; screen saver after 2 min idle while playing, not when paused | « the cover opens … », « full screen opens by itself … » |
| M8 | Long press: menu (like, play next, add to queue, see artist / album; albums: add to queue, to my albums); a long press never plays or opens | « long press on a track … », « long press on an album … » |
| M9 | Queue: ☰ with the count; ours first (≡ reorder, ✕ remove, Tout retirer), then Spotify's read only; Suivant plays ours, handed to Spotify one at a time | « long press on a track … queue sheet … » |
| M10 | ♥ on every liked track and saved album in lists, search, albums and the queue; follows a like from the menu | « ♥ on every liked track … » |
| M11 | Tapping a song of the queue starts it at once, never through the songs between (ours: one hand-over + one skip; Spotify's: play its context at that song, found by the song, never by its place in the list). Shuffled: the order shown is kept (fixed list, shuffle off), never shuffled again | « tapping a song of the queue … », « in a shuffled playlist … » |
| M12 | « Pour toi »: selections from the listening history (top tracks now / all time, recently played) play as a list; a playlist whose songs Spotify does not give (its own mixes, another account's) says so and still plays | « music « Pour toi » … » |
| M13 | My playlists / albums / artists / liked songs are complete: loaded page by page as the list scrolls; a liked song plays with the ones after it | « music: my playlists, albums … page by page » |
| M2 | Tapping a playlist / album / artist opens its tracks, never plays | « Mes playlists by default; tapping a playlist opens … » |
| M3 | Only a tapped track plays, inside the playlist / album it was tapped in | « a tapped track plays inside the playlist … » |
| M4 | ▶ Lecture (in order) and ⤮ Aléatoire (shuffled) on a playlist / album / artist | « … Lecture plays it in order », « Aléatoire starts the playlist shuffled … » |
| R1 | A recipe link typed in the home search opens it (sites not searched, e.g. Journal des Femmes) | « a recipe link typed in the home search … » |
| K1 | Cooking mode: one step at a time, duration highlighted with its timer, ingredients of the step, screen kept on; resume from the home | « cooking mode … » |
| K2 | Recipe sheet: servings scale quantities, ingredients tick, a step duration starts a timer | « recipe sheet … » |
| T1 | Several timers, ring + card on top until « Arrêter », +1 min, pause, kept after reload | « timers … » (fake clock) |
| T2 | Timers shared with the Kitchen Remote through kitchen-hub: started on either side, shown on both; a remote stop or « +1 min » silences the dashboard | « kitchen-hub: a timer started on the dashboard … », « kitchen-hub: a timer ends … » |
| R2 | The Kitchen Remote drives the dashboard's player (volume, play / pause) and gets what plays, with the cover in RGB565 | « kitchen-hub: the Kitchen Remote drives the dashboard's player … » |
| W1 | Home shows the weather (now, low/high, town); « Météo indisponible » and a retry every minute when it fails | « home shows the weather … » |
| S1 | « Aux courses » adds the unticked ingredients at the chosen servings, without duplicates; list grouped by recipe, tick, type, remove, clear ticked; QR code follows the list | « shopping list … » |
| I1 | Ideas: fridge + wishes sent to Claude, 4 ideas, an idea runs the recipe search | « ideas … » |
| I2 | Ideas without an Anthropic key: QR code holds the request as text, to paste in Claude on the phone | « ideas without an Anthropic key … » |
| I4 | Emptying the ideas field clears the ideas or the QR code | « ideas with a key: … emptying the field clears … » |
| I3 | With a key, 📱 still sends the request to the phone; the screen shows the month's cost and the credit left | « ideas with a key … », « ideas: the screen shows … » |
| U1 | Round ✕ in every search field empties it, only while it holds text | « round ✕ in every search field … » |
