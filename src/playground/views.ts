import type { Values } from './fields';

export type View = 'mycelium' | 'daw';

/** The DAW needs a track, so without music the link opens the mycelium. */
export const viewFromHash = (v: Values): View =>
  v.daw === '1' && v.music === '1' ? 'daw' : 'mycelium';

export function withView(v: Values, view: View): Values {
  const n = { ...v };
  if (view === 'daw') n.daw = '1';
  else delete n.daw;
  return n;
}

type Box = { left: number; top: number; width: number; height: number };

/** The transform (origin top left) that puts the box `to` where `from` is. */
export const flyTransform = (from: Box, to: Box): string =>
  `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`;
