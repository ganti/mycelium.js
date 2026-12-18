// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { openEmbed } from './embed-dialog';

const q = (s: string) => document.querySelector(s) as HTMLElement;

describe('openEmbed', () => {
  it('with/without music re-renders the code; closing removes the dialog', () => {
    openEmbed({ hasMusic: true, code: (m) => (m ? 'with' : 'without') });
    expect(q('dialog pre code').textContent).toBe('with');
    const radio = (v: string) =>
      q(`[role=radiogroup] input[value="${v}"]`) as HTMLInputElement;
    expect(radio('Music').checked).toBe(true);
    radio('No music').click();
    expect(q('dialog pre code').textContent).toBe('without');
    radio('Music').click();
    expect(q('dialog pre code').textContent).toBe('with');
    radio('No music').click();
    [...document.querySelectorAll('button')]
      .find((b) => b.ariaLabel === 'Close')
      ?.click();
    expect(document.querySelector('dialog')).toBeNull();
  });
  it('warns of a frame rate below 10, not at the lowest cap nor without a reading', () => {
    const slow = (fps?: number) => {
      openEmbed({ hasMusic: false, code: () => 'x', fps });
      const t = document.querySelector('.hint.slow')?.textContent ?? null;
      (document.querySelector('dialog') as HTMLDialogElement).close();
      return t;
    };
    expect(slow(7.4)).toContain('7 frames a second');
    expect(slow(9.4)).toContain('9 frames a second');
    expect(slow(9.7)).toBeNull(); // a cap of 10 reads just under it
    expect(slow(0)).toBeNull(); // not drawing: no reading
    expect(slow()).toBeNull();
  });
  it('the song hint shows only while Music is picked', () => {
    openEmbed({ hasMusic: true, code: () => 'x', fps: 5 });
    const song = () => document.querySelector('.hint.song');
    expect(song()?.textContent).toContain('YOUR-SONG.mp3');
    // the frame-rate warning comes first
    expect(q('.notes').firstElementChild?.classList.contains('slow')).toBe(
      true,
    );
    (
      q('[role=radiogroup] input[value="No music"]') as HTMLInputElement
    ).click();
    expect(song()).toBeNull();
    (q('[role=radiogroup] input[value="Music"]') as HTMLInputElement).click();
    expect(song()).not.toBeNull();
    (document.querySelector('dialog') as HTMLDialogElement).close();
    openEmbed({ hasMusic: false, code: () => 'x' });
    expect(song()).toBeNull();
    (document.querySelector('dialog') as HTMLDialogElement).close();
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
