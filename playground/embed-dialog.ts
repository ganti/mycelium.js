import { h, icon } from './panel';

/** A modal with the copy-ready embed code; removed when it closes. */
export function openEmbed(o: {
  code: (music: boolean) => string;
  hasMusic: boolean;
}): void {
  let music = o.hasMusic;
  const code = h('code', { textContent: o.code(music) });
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
          'Every setting you made is in this code. Paste it into your page. With music, host your MP3 yourself and replace YOUR-SONG.mp3. The link at the top opens these settings here again.',
      }),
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
