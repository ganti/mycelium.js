// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { fromHash, normalizeConfig } from '../audio/index';
import { createMusicSection, sidebarModulate } from './music';

const ev = () => ({ stop: vi.fn(), openDaw: vi.fn() });
const shown = (e: Element | null): boolean => {
  for (let n = e as HTMLElement | null; n; n = n.parentElement)
    if (n.hidden) return false;
  return !!e;
};

// A media element stand-in: the properties and events the section reads.
function fakeMedia() {
  const t = new EventTarget() as EventTarget & {
    paused: boolean;
    currentTime: number;
    duration: number;
    play(): Promise<void>;
    pause(): void;
  };
  t.paused = true;
  t.currentTime = 0;
  t.duration = 200;
  t.play = vi.fn(async () => {
    t.paused = false;
    t.dispatchEvent(new Event('play'));
  });
  t.pause = vi.fn(() => {
    t.paused = true;
    t.dispatchEvent(new Event('pause'));
  });
  return t;
}

describe('music section', () => {
  it('without a track the line is one Pick a track button that opens the DAW', () => {
    const on = ev();
    const s = createMusicSection(on);
    expect(s.el.tagName).toBe('DIV');
    expect(s.el.classList.contains('mline')).toBe(true);
    expect(s.el.hidden).toBe(true);
    const pick = s.pick as HTMLButtonElement;
    expect(shown(pick)).toBe(true);
    expect(pick.textContent).toBe('Pick a track');
    expect(shown(s.el.querySelector('.player'))).toBe(false);
    pick.click();
    expect(on.openDaw).toHaveBeenCalledOnce();
  });

  it('a track shows the player; the card opens the DAW; stop and back', () => {
    const on = ev();
    const s = createMusicSection(on);
    s.setTrack({ title: 'Mycel', artist: 'Mason Watrous' });
    expect(shown(s.pick)).toBe(false);
    expect(s.el.hidden).toBe(false);
    expect(shown(s.el.querySelector('.player'))).toBe(true);
    expect(s.el.querySelector('.mtitle')?.textContent).toBe('Mycel');
    (s.el.querySelector('.np') as HTMLButtonElement).click();
    expect(on.openDaw).toHaveBeenCalledOnce();
    (
      [...s.el.querySelectorAll('button')].find(
        (b) => b.ariaLabel === 'Stop music',
      ) as HTMLButtonElement
    ).click();
    expect(on.stop).toHaveBeenCalledOnce();
    s.setTrack(null);
    expect(shown(s.pick)).toBe(true);
    expect(shown(s.el.querySelector('.player'))).toBe(false);
  });

  it('bind: the button toggles play/pause and the seek range sets currentTime', () => {
    const s = createMusicSection(ev());
    const a = fakeMedia();
    s.bind(a as unknown as HTMLMediaElement);
    const play = s.el.querySelector('.transport button') as HTMLButtonElement;
    play.click();
    expect(a.play).toHaveBeenCalled();
    a.dispatchEvent(new Event('durationchange'));
    const seek = s.el.querySelector('input[type=range]') as HTMLInputElement;
    expect(seek.max).toBe('200');
    seek.value = '42';
    seek.dispatchEvent(new Event('input'));
    expect(a.currentTime).toBe(42);
    a.dispatchEvent(new Event('timeupdate'));
    expect(s.el.textContent).toContain('0:42');
    play.click();
    expect(a.pause).toHaveBeenCalled();
  });

  it("setStatus('error') shows the message", () => {
    const s = createMusicSection(ev());
    s.setStatus('error', 'fetch 404');
    const st = s.el.querySelector('.mstatus') as HTMLElement;
    expect(shown(st)).toBe(true);
    expect(st.textContent).toContain('fetch 404');
    s.setStatus('ready');
    expect(shown(st)).toBe(false);
  });
});

describe('sidebarModulate', () => {
  const v = { seed: 1, 'mod.glow': 0.7, 'mod.flow': 0.2 };

  it('removing a trigger gives the output back to the sidebar', () => {
    const withGlow = fromHash((k) =>
      k === 'daw.dev' ? 'loud.cv.glow.0,1,0.1,0.3,0,1' : null,
    );
    expect(sidebarModulate(v, withGlow)).not.toHaveProperty('glow');
    const configWithoutGlow = normalizeConfig({ triggers: [] });
    expect(sidebarModulate(v, configWithoutGlow).glow).toBe(0.7);
  });

  it("music off sends the sidebar's pins again", () => {
    expect(sidebarModulate(v, null)).toEqual({
      flow: 0.2,
      glow: 0.7,
      hue: 0.5,
      swell: 0,
      cluster: 0,
    });
  });
});
