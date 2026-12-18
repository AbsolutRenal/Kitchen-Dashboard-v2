// Entry point. Load order matters only here; modules talk through imports.
import { initNav } from './nav.js';
import * as nav from './nav.js';
import { initClock } from './clock.js';
import { initKeyboard, close as closeKeyboard } from './keyboard.js';
import { initRecipes } from './recipes.js';
import { initCook } from './cook.js';
import { initTimers } from './timers.js';
import { initHub } from './hub.js';
import { initRemoteLink } from './remote-link.js';
import { initPlayer } from './player.js';
import { initMusic, playerError } from './music.js';
import { initNowFull } from './nowfull.js';
import { initQueue } from './queue.js';
import { initDragScroll } from './dragscroll.js';
import { initClearable } from './clearable.js';
import { initWeather } from './weather.js';
import { initShopping } from './shopping.js';
import { initIdeas } from './ideas.js';
import { initTheme } from './theme.js';

initTheme();
initClock();
initDragScroll();
initKeyboard();
initClearable();
initTimers();
initHub();   // not awaited: the page works without the hub
initRecipes();
initCook();
initWeather();
initShopping();
initIdeas();
nav.onChange(() => closeKeyboard());   // changing screen closes the keyboard
await initPlayer({ onError: playerError });
initMusic();
initNowFull();
initQueue();
initRemoteLink();
initNav();   // last: renders the first screen and notifies the modules
