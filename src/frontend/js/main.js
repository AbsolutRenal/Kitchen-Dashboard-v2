// Entry point. Load order matters only here; modules talk through imports.
import { initNav } from './nav.js';
import { initClock } from './clock.js';
import { initKeyboard, close as closeKeyboard } from './keyboard.js';
import { initRecipes } from './recipes.js';
import { initPlayer } from './player.js';
import { initBubble, close as closeBubble } from './bubble.js';
import { initMusic, playerError } from './music.js';
import * as nav from './nav.js';
import { initDragScroll } from './dragscroll.js';

initClock();
initDragScroll();
initKeyboard();
initRecipes();
nav.onChange(() => { closeKeyboard(); closeBubble(); });   // changing screen closes overlays
await initPlayer({ onError: playerError });
initBubble();
initMusic();
initNav();   // last: renders the first screen and notifies the modules
