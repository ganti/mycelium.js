import type { MusicConfig } from '../src/audio/index';
import { connectedCvs } from '../src/audio/index';
import type { ModulateValues } from '../src/index';
import { toModulate, type Values } from './fields';
import { h, ICONS, icon } from './panel';

/** What the sidebar sends to modulate(): its pins, minus the CVs the music drives. */
export function sidebarModulate(
  v: Values,
  music: MusicConfig | null,
): ModulateValues {
  return toModulate(v, music ? connectedCvs(music) : undefined);
}

export interface MusicSection {
  /** The Music group: a <details> outside the panel's one-open rule. */
  el: HTMLDetailsElement;
  setTrack(t: { title: string; artist?: string; cover?: string } | null): void;
  setStatus(s: 'idle' | 'loading' | 'ready' | 'error', msg?: string): void;
  bind(audio: HTMLMediaElement): void;
}

const clock = (s: number) => {
  const n = Number.isFinite(s) ? Math.floor(s) : 0;
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
};

export function createMusicSection(on: {
  stop(): void;
  openDaw(): void;
}): MusicSection {
  let loaded = false;
  const status = h('p', { className: 'mstatus', hidden: true });
  const cover = h('img', { className: 'cover', alt: '' });
  const title = h('span', { className: 'mtitle' });
  const artist = h('span', { className: 'martist' });
  const card = h(
    'button',
    {
      type: 'button',
      className: 'np',
      title: 'Open in DAW (D)',
      onclick: () => on.openDaw(),
    },
    cover,
    h('span', {}, title, artist),
    icon('chevron'),
  );
  card.setAttribute('aria-keyshortcuts', 'D');
  const play = h(
    'button',
    { type: 'button', className: 'ib', ariaLabel: 'Play' },
    icon('play'),
  );
  const seek = h('input', {
    type: 'range',
    min: '0',
    max: '0',
    step: 'any',
    value: '0',
    ariaLabel: 'Seek',
  });
  const time = h('span', { className: 'mtime', textContent: '0:00 / 0:00' });
  const stop = h(
    'button',
    {
      type: 'button',
      className: 'ib',
      ariaLabel: 'Stop music',
      title: 'Stop music',
      onclick: () => on.stop(),
    },
    icon('close'),
  );
  const hint = h('span', { className: 'mhint' }, 'Pick a track', icon('ext'));
  const el = h(
    'details',
    { className: 'music empty' },
    h(
      'summary',
      {},
      h('span', { textContent: 'Music' }),
      hint,
      icon('chevron'),
    ),
    status,
    h(
      'div',
      { className: 'player' },
      card,
      h('div', { className: 'transport' }, play, seek, time, stop),
    ),
  );
  // Without a track the header is a way into the DAW, not a fold.
  (el.firstChild as HTMLElement).onclick = (e) => {
    if (loaded) return;
    e.preventDefault();
    on.openDaw();
  };

  return {
    el,
    setTrack(t) {
      if (t && !loaded) el.open = true;
      loaded = !!t;
      if (!t) el.open = false;
      el.classList.toggle('empty', !t);
      hint.hidden = !!t;
      title.textContent = t?.title ?? '';
      artist.textContent = t?.artist ?? '';
      artist.hidden = !t?.artist;
      cover.hidden = !t?.cover;
      cover.src = t?.cover ?? '';
    },
    setStatus(s, msg) {
      status.hidden = s === 'idle' || s === 'ready';
      status.classList.toggle('err', s === 'error');
      status.textContent =
        s === 'error'
          ? `Could not load the track: ${msg ?? 'unknown error'}`
          : 'Loading…';
    },
    bind(audio) {
      const sync = () => {
        const d = Number.isFinite(audio.duration) ? audio.duration : 0;
        seek.max = String(d);
        seek.valueAsNumber = audio.currentTime;
        seek.style.setProperty('--p', String(d ? audio.currentTime / d : 0));
        time.textContent = `${clock(audio.currentTime)} / ${clock(d)}`;
      };
      const icons = () => {
        const p = audio.paused;
        play.ariaLabel = p ? 'Play' : 'Pause';
        play.title = play.ariaLabel;
        (play.firstChild as SVGElement).innerHTML = ICONS[p ? 'play' : 'pause'];
      };
      play.onclick = () => {
        if (audio.paused) audio.play().catch(() => {});
        else audio.pause();
      };
      seek.oninput = () => {
        audio.currentTime = seek.valueAsNumber;
        sync();
      };
      for (const e of [
        'timeupdate',
        'durationchange',
        'loadedmetadata',
        'seeked',
        'emptied',
      ])
        audio.addEventListener(e, sync);
      for (const e of ['play', 'pause', 'ended', 'emptied'])
        audio.addEventListener(e, icons);
      sync();
      icons();
    },
  };
}
