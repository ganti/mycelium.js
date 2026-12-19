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

/**
 * The end keyframe (origin top left) that scales `from` evenly to cover `to`, centred,
 * with the overflow cropped, as the library fills a resized box, so nothing stretches.
 */
export function flyInto(from: Box, to: Box) {
  const s = Math.max(to.width / from.width, to.height / from.height);
  const x = (from.width * s - to.width) / 2;
  const y = (from.height * s - to.height) / 2;
  return {
    transform: `translate(${to.left - from.left - x}px, ${to.top - from.top - y}px) scale(${s})`,
    clipPath: `inset(${y / s}px ${x / s}px ${y / s}px ${x / s}px)`,
  };
}
