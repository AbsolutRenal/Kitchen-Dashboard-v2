// Entry point. Load order matters only here; modules talk through imports.
import { initNav } from './nav.js';
import * as nav from './nav.js';
import { initClock } from './clock.js';
import { initKeyboard, close as closeKeyboard } from './keyboard.js';
import { initRecipes } from './recipes.js';
import { initCook } from './cook.js';
import { initTimers } from './timers.js';
import { initPlayer } from './player.js';
import { initMusic, playerError } from './music.js';
import { initDragScroll } from './dragscroll.js';
import { initClearable } from './clearable.js';

initClock();
initDragScroll();
initKeyboard();
initClearable();
initTimers();
initRecipes();
initCook();
nav.onChange(() => closeKeyboard());   // changing screen closes the keyboard
await initPlayer({ onError: playerError });
initMusic();
initNav();   // last: renders the first screen and notifies the modules
