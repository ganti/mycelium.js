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
