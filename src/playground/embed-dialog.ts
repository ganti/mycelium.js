import { SONG_PLACEHOLDER } from '../audio/index';
import { h, icon } from './panel';

const hint = (
  kind: 'slow' | 'song',
  title: string,
  ...body: (string | Node)[]
) =>
  h(
    'div',
    { className: `hint ${kind}`, role: 'note' },
    icon(kind === 'slow' ? 'gauge' : 'note'),
    h('strong', { textContent: title }),
    h('p', {}, ...body),
  );

/** A modal with the copy-ready embed code; removed when it closes. `fps` is the live frame rate. */
export function openEmbed(o: {
  code: (music: boolean) => string;
  hasMusic: boolean;
  fps?: number;
}): void {
  let music = o.hasMusic;
  const code = h('code', { textContent: o.code(music) });
  const n = Math.round(o.fps ?? 0);
  // below 9.5: the lowest cap, 10, reads just under 10
  const slow =
    o.fps && o.fps < 9.5
      ? hint(
          'slow',
          `Low frame rate: ${n} frames a second`,
          `You can use this code, but on this computer the picture draws only ${n} frames a second, so it may stutter on your page too. Fewer nuclei (Density) or a larger Scale make it smoother.`,
        )
      : null;
  const song = hint(
    'song',
    'Add your song',
    'Put your MP3 on your website and write its address in place of ',
    h('code', { textContent: SONG_PLACEHOLDER }),
    ' in the code. The mycelium then moves to your music as it does here. Browsers play sound only after a visitor has clicked or pressed a key on the page, so the music may start then.',
  );
  const notes = h('div', { className: 'notes' });
  const syncNotes = () =>
    notes.replaceChildren(
      ...[slow, music ? song : null].filter((x) => x !== null),
    );
  syncNotes();
  let copied: ReturnType<typeof setTimeout> | undefined;
  const note = h('span', { className: 'note', role: 'status' });
  const copy = h('button', {
    type: 'button',
    className: 'ib copy',
    ariaLabel: 'Copy code',
    title: 'Copy code',
  });
  copy.append(icon('copy'));
  const show = (text: string, ok: boolean) => {
    note.textContent = text;
    copy.replaceChildren(icon(ok ? 'check' : 'copy'));
    clearTimeout(copied);
    copied = setTimeout(() => {
      note.textContent = '';
      copy.replaceChildren(icon('copy'));
    }, 1500);
  };
  const fail = () => {
    show('Select and copy', false);
    getSelection()?.selectAllChildren(code);
  };
  copy.onclick = () =>
    navigator.clipboard
      ?.writeText(o.code(music))
      .then(() => show('Copied', true), fail) ?? fail();
  const pick = h(
    'div',
    { className: 'seg', role: 'radiogroup', ariaLabel: 'Music' },
    ...(['Music', 'No music'] as const).map((value, i) =>
      h(
        'label',
        {},
        h('input', {
          type: 'radio',
          name: 'embed-music',
          value,
          checked: i === 0,
          onchange: () => {
            music = i === 0;
            code.textContent = o.code(music);
            syncNotes();
          },
        }),
        icon(i === 0 ? 'note' : 'noNote'),
        h('span', { textContent: value }),
      ),
    ),
  );
  const close = h('button', {
    type: 'button',
    className: 'ib',
    ariaLabel: 'Close',
  });
  close.append(icon('close'));
  const d = h(
    'dialog',
    { id: 'embed', ariaLabel: 'Embed this mycelium on your website' },
    h(
      'div',
      {},
      h(
        'header',
        {},
        h('h2', { textContent: 'Embed this mycelium on your website' }),
        close,
      ),
      h('p', {
        textContent:
          'Copy this code into your website to show this mycelium there, just as you set it up here. The link in its first line brings you back to these settings.',
      }),
      notes,
      h(
        'div',
        { className: 'code' },
        h('div', {}, ...(o.hasMusic ? [pick] : []), note, copy),
        h('pre', {}, code),
      ),
    ),
  );
  close.onclick = () => d.close();
  // the dialog has no padding, so only a backdrop click targets it
  let down: EventTarget | null = null;
  d.onpointerdown = (e) => {
    down = e.target;
  };
  d.onclick = (e) => {
    if (e.target === d && down === d) d.close();
  };
  d.onclose = () => {
    clearTimeout(copied);
    d.remove();
  };
  document.body.append(d);
  d.showModal();
}
