// radioKeys.js: arrow keys for a role="radiogroup" of cards (ui/PickCard). They only move the focus; Enter or Space
// chooses, because a choice is saved at once and moving past a card must not change the preset.
const STEP = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** The group's `onkeydown`. */
export function radioKeys(event) {
  const step = STEP[event.key];
  if (!step) return;
  const cards = [...event.currentTarget.querySelectorAll('[role="radio"]')];
  const at = cards.indexOf(event.target.closest('[role="radio"]'));
  if (at < 0) return;
  event.preventDefault();
  cards[(at + step + cards.length) % cards.length].focus();
}
