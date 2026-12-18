# Releasing to npm

The npm package `mycelium` holds only the library: `dist/` (the minified `mycelium.js`, `audio.js` and `mycelium.iife.js`, plus type declarations), README, LICENSE and package.json. The playground, docs, scripts and tests stay out. The embed code loads from the Pages site, not from npm.

## Versions

- **Major:** decided by hand. Change package.json's version to `X.0.0` (and nothing else) and merge it into main; that publishes `X.0.0` even without a library change.
- **Minor:** counted by the workflow. Every release is a minor one; there are no patch versions.
- The workflow takes the newest version on npm: if package.json's major is higher, it publishes `X.0.0`, otherwise npm's minor + 1 (1.7.0 → 1.8.0; 2.0.0 → 2.1.0).
- The version is set only in the CI checkout and never committed. The tag `vX.Y.0` and its GitHub release record the commit.
- A change to what a seed grows is a minor, unless it is decided to be a major.

## The workflow

`.github/workflows/PublishNPM.yml` runs on every push to main, and by hand with `npm run release`. Apart from a new major, it publishes only when the built `dist/` differs from the newest version on npm, so a change to the playground, docs or tests releases nothing. It also skips a commit that already has a `v*` tag. It publishes through trusted publishing with provenance; no token is stored.

## First publish (by hand, once)

npm offers trusted publishing only for a package that already exists.

1. From a clean main checkout: `npm login`, `npm ci` (so the build matches CI's), then `npm publish` (asks for the 2FA code). This is 1.0.0.
2. `gh release create v1.0.0 --target main --generate-notes`
3. Right after (a library merge before this fails; rerun it afterwards), on npmjs.com, package mycelium → Settings → Trusted Publisher → GitHub Actions: owner `ganti`, repo `mycelium.js`, workflow `PublishNPM.yml`, no environment. Then Publishing access → require 2FA and disallow tokens.

The next push to main that changes the library publishes 1.1.0.
