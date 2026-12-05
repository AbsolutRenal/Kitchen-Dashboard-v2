// Round « ✕ » inside every search field, at the right, shown as soon as the
// field holds text. Tapping it empties the field (and keeps the keyboard).
import { el } from './util.js';

const sync = (input, btn) => { btn.hidden = !input.value; };

export function initClearable() {
  for (const input of document.querySelectorAll('input[data-kb]')) {
    let host = input.parentElement;
    if (input.classList.contains('field')) {   // stand-alone field: wrap it
      host = el('span', { class: 'clear-wrap' });
      input.replaceWith(host);
      host.append(input);
    }
    const btn = el('button', { type: 'button', class: 'clear-x', 'aria-label': 'Vider le champ', textContent: '✕' });
    btn.hidden = true;
    input.after(btn);
    btn.addEventListener('pointerdown', (e) => e.preventDefault());   // keep focus
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    input.addEventListener('input', () => sync(input, btn));
    input.addEventListener('change', () => sync(input, btn));
  }
}

/** Call after setting a field's value from code. */
export function syncClear(input) {
  input.dispatchEvent(new Event('change'));
}
