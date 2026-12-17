import { it, expect, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import ConfirmButton from './ConfirmButton.svelte';

function setup(props = {}) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const onConfirm = vi.fn();
  const app = mount(ConfirmButton, { target, props: { label: 'Remove', onConfirm, ...props } });
  flushSync();
  return { target, app, onConfirm };
}

it('shows only the label button until clicked, then reveals Confirm/Cancel', () => {
  const { target, app } = setup();
  expect(target.querySelectorAll('button').length).toBe(1);
  expect(target.querySelector('button').textContent).toBe('Remove');

  target.querySelector('button').click();
  flushSync();

  const buttons = [...target.querySelectorAll('button')].map((b) => b.textContent);
  expect(buttons).toEqual(['Confirm remove', 'Cancel']);
  unmount(app);
});

it('does not call onConfirm on the first click - only after the second', () => {
  const { target, app, onConfirm } = setup();
  target.querySelector('button').click();
  flushSync();
  expect(onConfirm).not.toHaveBeenCalled();

  [...target.querySelectorAll('button')].find((b) => b.textContent === 'Confirm remove').click();
  flushSync();
  expect(onConfirm).toHaveBeenCalledTimes(1);
  unmount(app);
});

it('Cancel backs out without calling onConfirm, restoring the label button', () => {
  const { target, app, onConfirm } = setup();
  target.querySelector('button').click();
  flushSync();
  [...target.querySelectorAll('button')].find((b) => b.textContent === 'Cancel').click();
  flushSync();

  expect(onConfirm).not.toHaveBeenCalled();
  expect(target.querySelectorAll('button').length).toBe(1);
  expect(target.querySelector('button').textContent).toBe('Remove');
  unmount(app);
});

it('uses confirmLabel and prompt when given', () => {
  const { target, app } = setup({ confirmLabel: 'Confirm delete', prompt: 'Delete "Rex"?' });
  target.querySelector('button').click();
  flushSync();

  expect(target.querySelector('.confirm-prompt').textContent).toBe('Delete "Rex"?');
  expect([...target.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Confirm delete', 'Cancel']);
  unmount(app);
});

it('disabled prevents entering the confirm state', () => {
  const { target, app, onConfirm } = setup({ disabled: true });
  const button = target.querySelector('button');
  expect(button.disabled).toBe(true);
  button.click();
  flushSync();

  expect(target.querySelectorAll('button').length).toBe(1); // still just the label button
  expect(onConfirm).not.toHaveBeenCalled();
  unmount(app);
});

it('moves focus to the Confirm button when the swap happens', () => {
  const { target, app } = setup();
  target.querySelector('button').click();
  flushSync();
  expect(document.activeElement).toBe(target.querySelector('[data-confirm-yes]'));
  unmount(app);
});

it('an unanswered confirm reverts to the label after 4 s', () => {
  vi.useFakeTimers();
  const { target, app, onConfirm } = setup();
  target.querySelector('button').click();
  flushSync();
  expect(target.querySelector('[data-confirm-yes]')).not.toBeNull();
  vi.advanceTimersByTime(3900);
  flushSync();
  expect(target.querySelector('[data-confirm-yes]')).not.toBeNull();
  vi.advanceTimersByTime(200);
  flushSync();
  expect(target.querySelector('[data-confirm-yes]')).toBeNull();
  expect(target.querySelector('button').textContent).toBe('Remove');
  expect(onConfirm).not.toHaveBeenCalled();
  unmount(app);
  vi.useRealTimers();
});

it('the default look is the danger button, and the confirm verb comes from the label', () => {
  const { target, app } = setup({ label: 'Reset path and points' });
  const first = target.querySelector('button');
  expect(first.className).toContain('btn-danger');
  first.click();
  flushSync();
  expect([...target.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Confirm reset', 'Cancel']);
  unmount(app);
});

it('with a variant it renders ui/Button styling, confirms in the danger look, and keeps focus on Confirm', () => {
  const { target, app, onConfirm } = setup({ variant: 'ghost', size: 'small', confirmLabel: 'Sure' });
  const first = target.querySelector('button');
  expect(first.className).toContain('btn-ghost');
  expect(first.className).toContain('btn-sm');
  first.click();
  flushSync();
  const yes = [...target.querySelectorAll('button')].find((b) => b.textContent === 'Sure');
  expect(yes.className).toContain('btn-danger');
  expect(yes.className).toContain('is-confirming');
  expect(document.activeElement).toBe(yes);
  yes.click();
  flushSync();
  expect(onConfirm).toHaveBeenCalledTimes(1);
  unmount(app);
});

it('hands focus back to the first button on Cancel and when it reverts, and not if focus has moved on', async () => {
  vi.useFakeTimers();
  const { target, app } = setup();
  const other = document.body.appendChild(document.createElement('button'));
  const ask = () => { target.querySelector('button').click(); flushSync(); };
  ask();
  [...target.querySelectorAll('button')].find((b) => b.textContent === 'Cancel').focus();
  document.activeElement.click();
  await vi.advanceTimersByTimeAsync(0);
  expect(document.activeElement.textContent).toBe('Remove');
  ask();
  await vi.advanceTimersByTimeAsync(4100);
  expect(document.activeElement.textContent).toBe('Remove');
  ask();
  other.focus();
  await vi.advanceTimersByTimeAsync(4100);
  expect(document.activeElement).toBe(other);
  other.remove();
  unmount(app);
  vi.useRealTimers();
});
