/// <reference types="vite/client" />

export interface Track {
  name: string;
  url: string;
}

const files = import.meta.glob<string>(
  '../../docs/music/*.{bin,mp3,wav,flac,ogg,m4a}',
  {
    query: '?url',
    import: 'default',
    eager: true,
  },
);

/** Demo tracks; `name` is the file name, which is what `daw.track` holds. */
export const TRACKS: Track[] = Object.entries(files)
  .map(([path, url]) => ({ name: path.slice(path.lastIndexOf('/') + 1), url }))
  .sort((a, b) => a.name.localeCompare(b.name));
