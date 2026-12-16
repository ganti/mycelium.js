# Releasing to npm

Status: planned, not yet published.

The files below are already on `develop` (package.json with the `release` script, `scripts/next-version.js` and its test, `.github/workflows/publish.yml`), but nothing has run them yet. Before step 1, reread each of them against this plan and fix any difference: this plan is what puts them into use.

## Decisions

- Package name `mycelium` (no `.js`); the repo stays `mycelium.js`. First version 1.0.0.
- The package ships only `dist/` (`"files": ["dist"]`), plus README, LICENSE and package.json: 27 files, about 84 kB.
- The embed code stays on the Pages site, not npm.
- Publishing goes through a hand-started workflow, `publish.yml`, which `npm run release` starts with `gh workflow run publish.yml --ref main`. It fails unless it runs on main. It publishes with provenance through trusted publishing, so no token is stored.
- Later: one workflow on push to main that builds once, deploys Pages and publishes.

## Versioning

- package.json sets only the major version. It stays `1.0.0`, and a new major version means changing it to `2.0.0` (nothing else).
- The workflow works out the version from the newest one on npm:
  - nothing on npm yet: package.json's version (1.0.0);
  - package.json's major is higher than npm's: `X.0.0` (npm 1.7.0, package.json 2.0.0 → 2.0.0);
  - otherwise npm's minor + 1 (1.7.0 → 1.8.0; 2.0.0 → 2.1.0).
- No patch versions: every release is a minor one.
- The version is set only in the CI checkout (`npm version <v> --no-git-tag-version`) and never committed, because main takes no bot commits. The git tag `vX.Y.0` and the GitHub release record which commit each version came from.
- If main's commit already has a `v*` tag (`git ls-remote --tags origin` matches `$GITHUB_SHA`), the run skips, so starting it twice publishes nothing.

## Files

1. `package.json`: add the script `"release": "gh workflow run publish.yml --ref main"`. (Name, version 1.0.0, author, keywords, links: done.)
2. `scripts/next-version.js`: `nextVersion(pkgVersion, latestOnNpm)` with the rules above. Run as `node scripts/next-version.js <latest>`, it prints the next version. `scripts/next-version.test.js` covers four cases: first publish, minor up, raised major, minor after a major.
3. `.github/workflows/publish.yml`, in order:
   - fail unless on main;
   - skip if the commit already has a `v*` tag;
   - checkout, Node 24 (trusted publishing needs npm 11.5+), registry-url, `npm ci`;
   - `LATEST=$(npm view mycelium version || true)`, then `NEXT=$(node scripts/next-version.js "$LATEST")`;
   - `npm version "$NEXT" --no-git-tag-version`;
   - `npm publish`. prepublishOnly runs check, test, build, check:size and check:package;
   - `gh release create "v$NEXT" --target "$GITHUB_SHA" --generate-notes`.
   - Permissions: `contents: write`, `id-token: write`. Concurrency group `publish`.

## Steps (after "ready")

1. Reread the files above and check them against this plan, then run check, test, build, check:package and a pack dry run. Commit on `npm`, open a PR into develop, then the develop→main PR.
2. User: first publish by hand from a clean main checkout, `npm publish` with the 2FA code. This gives 1.0.0. It must be manual, because npm offers Trusted Publisher only for a package that already exists.
3. User: on npmjs.com, open package mycelium → Settings → Trusted Publisher → GitHub Actions. Owner `ganti`, repo `mycelium.js`, workflow `publish.yml`, no environment. Then Publishing access → require 2FA and disallow tokens.
4. Create the v1.0.0 tag and release by hand for the first publish: `gh release create v1.0.0 --target main --generate-notes`.
5. The next `npm run release` publishes 1.1.0. That is the workflow's first real run.

## Open

- Does a change to what a seed grows count as a major version (it changes every existing embed's look)?
