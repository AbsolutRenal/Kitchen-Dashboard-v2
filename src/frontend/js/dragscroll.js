// Drag to scroll for lists (.scroll), when the touch screen reaches Chromium as
// a mouse (some Pi setups: X11/XWayland, or touch not seen as touch). Real touch
// events keep the browser's own scrolling; this only handles pointerType "mouse".
// A drag of more than a few pixels scrolls (with momentum) and cancels the tap
// it started on, so dragging over a card does not open it.
const THRESHOLD = 8;        // px before a press becomes a drag
const FRICTION = 0.94;      // momentum decay per frame

let drag = null;            // { el, y, top, moved, samples }
let glide = 0;              // requestAnimationFrame id of the momentum

function scrollable(target) {
  for (let el = target; el && el !== document.body; el = el.parentElement) {
    if (el.classList?.contains('scroll') && el.scrollHeight > el.clientHeight + 1) return el;
  }
  return null;
}

function stopGlide() { if (glide) cancelAnimationFrame(glide); glide = 0; }

function onDown(e) {
  stopGlide();
  if (e.pointerType !== 'mouse' || e.button !== 0) return;
  if (e.target.closest('input, textarea, #keyboard, [data-noscroll]')) return;
  const el = scrollable(e.target);
  if (!el) return;
  drag = { el, y: e.clientY, top: el.scrollTop, moved: false, samples: [[e.timeStamp, e.clientY]] };
}

function onMove(e) {
  if (!drag || e.pointerType !== 'mouse') return;
  const dy = e.clientY - drag.y;
  if (!drag.moved && Math.abs(dy) < THRESHOLD) return;
  drag.moved = true;
  drag.el.scrollTop = drag.top - dy;
  drag.samples.push([e.timeStamp, e.clientY]);
  if (drag.samples.length > 5) drag.samples.shift();
  e.preventDefault();       // no text selection / native drag while scrolling
}

function onUp(e) {
  if (!drag || e.pointerType !== 'mouse') return;
  const { el, moved, samples } = drag;
  drag = null;
  if (!moved) return;
  // the click that follows this release must not reach the card under it
  const eat = (c) => { c.stopPropagation(); c.preventDefault(); };
  window.addEventListener('click', eat, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', eat, true), 300);   // if no click came
  const [t0, y0] = samples[0], [t1, y1] = samples.at(-1);
  let v = t1 > t0 ? (y1 - y0) / (t1 - t0) * 16 : 0;   // px per frame
  const step = () => {
    if (Math.abs(v) < 0.5) { glide = 0; return; }
    el.scrollTop -= v; v *= FRICTION;
    glide = requestAnimationFrame(step);
  };
  glide = requestAnimationFrame(step);
}

export function initDragScroll() {
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('pointermove', onMove, { capture: true, passive: false });
  document.addEventListener('pointerup', onUp, true);
  document.addEventListener('pointercancel', () => { drag = null; }, true);
  // A press on a picture (covers, recipe photos) must scroll, not start the
  // browser's own drag of the image: that would cancel the pointer and the scroll.
  document.addEventListener('dragstart', (e) => e.preventDefault(), true);
}
