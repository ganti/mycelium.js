// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { openEmbed } from './embed-dialog';

const q = (s: string) => document.querySelector(s) as HTMLElement;

describe('openEmbed', () => {
  it('with/without music re-renders the code; closing removes the dialog', () => {
    openEmbed({ hasMusic: true, code: (m) => (m ? 'with' : 'without') });
    expect(q('dialog code').textContent).toBe('with');
    const radio = (v: string) =>
      q(`[role=radiogroup] input[value="${v}"]`) as HTMLInputElement;
    expect(radio('Music').checked).toBe(true);
    radio('No music').click();
    expect(q('dialog code').textContent).toBe('without');
    radio('Music').click();
    expect(q('dialog code').textContent).toBe('with');
    radio('No music').click();
    [...document.querySelectorAll('button')]
      .find((b) => b.ariaLabel === 'Close')
      ?.click();
    expect(document.querySelector('dialog')).toBeNull();
  });
  it('has no music choice without a track', () => {
    openEmbed({ hasMusic: false, code: () => 'x' });
    expect(document.querySelector('[role=radiogroup]')).toBeNull();
    (document.querySelector('dialog') as HTMLDialogElement).close();
  });
  it('a backdrop click closes only when the press began on the dialog', () => {
    openEmbed({ hasMusic: false, code: () => 'x' });
    const d = q('dialog');
    q('code').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    d.click();
    expect(document.querySelector('dialog')).not.toBeNull();
    d.dispatchEvent(new Event('pointerdown'));
    d.click();
    expect(document.querySelector('dialog')).toBeNull();
  });
  it('a failed copy tells the user to copy by hand', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('no')) },
      configurable: true,
    });
    openEmbed({ hasMusic: false, code: () => 'x' });
    const b = q('.copy');
    b.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(q('.note').textContent).toBe('Select and copy');
    (document.querySelector('dialog') as HTMLDialogElement).close();
  });
  it('without a clipboard it tells the user to copy by hand', () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    });
    openEmbed({ hasMusic: false, code: () => 'x' });
    const b = q('.copy');
    b.click();
    expect(q('.note').textContent).toBe('Select and copy');
    (document.querySelector('dialog') as HTMLDialogElement).close();
  });
});
