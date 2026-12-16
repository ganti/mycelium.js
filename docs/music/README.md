# docs/music

Demo tracks for the audio analyzer playground (`npm run dev:audio`). The tracks are committed so the published playground can play them; the npm package ships only `dist/`, so they are never packed.

## What is read from each file

The analyzer reads the file's own tags (ID3v2 for MP3). Nothing else is needed.

| Shown as | Tag | If missing |
|---|---|---|
| Title | `TIT2` (title) | the file name without its extension |
| Artist | `TPE1` (artist) | "Unknown artist" |
| Album | `TALB` (album) | left out |
| Year | `TYER` / `TDRC` (date) | left out |
| Track number | `TRCK` (track) | left out |
| Cover | `APIC` (attached picture) | a generated cover: a record drawn in colours picked from artist and title, with the artist's initials |
| Links, start position | the comment (`COMM`, see below), plus any URL frames (`WOAR`, `WXXX`) for links | no links; starts at 0:00 |

Duration and BPM are not tags: they come from decoding and analysing the audio.

## Metadata in the comment

The comment (`COMM`) carries what ID3 has no frame for. Everything in it is optional, and tags in square brackets can go anywhere in it, in any order.

| Write | Does |
|---|---|
| a bare URL | a link named after its site: Bandcamp, SoundCloud, YouTube, Spotify, Discogs, otherwise the host name |
| `[Label: URL]` | a link with its own label |
| `[skip to: 42]` | starts the track at 42 s when it is loaded (decimals are fine); never shown |

Bandcamp downloads already carry a bare URL in their comment (`Visit https://artist.bandcamp.com`), so their link works out of the box. A URL that appears twice is shown once, and its label wins. Anything else in the comment is ignored.

```
Visit https://artist.bandcamp.com [SoundCloud: https://soundcloud.com/artist] [Live set: https://youtube.com/watch?v=…] [skip to: 42]
```

This shows three links, "Bandcamp", "SoundCloud" and "Live set", and starts playback at 0:42.

To edit a comment, use any tag editor (for example Mp3tag or Kid3), or ffmpeg:

```bash
ffmpeg -i in.mp3 -map 0 -c copy -id3v2_version 3 -metadata comment="Visit https://artist.bandcamp.com [skip to: 42]" out.mp3
```

## Order

The track list is sorted by file name, so a prefix such as `01_` sets the order; the list shows the tagged artist and title, not the file name.

## File names

Avoid `#` in file names: Vite's dev server cannot serve them (it answers 404), so such a track will not load in the analyzer. Spaces and accents are fine.
