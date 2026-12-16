// package.json sets only the major; the minor counts up from the newest version on npm
export function nextVersion(pkgVersion, latest) {
  if (!latest) return pkgVersion;
  const major = Number(pkgVersion.split('.')[0]);
  const [m, n] = latest.split('.').map(Number);
  return major > m ? `${major}.0.0` : `${m}.${n + 1}.0`;
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const { readFileSync } = await import('node:fs');
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  console.log(nextVersion(pkg.version, process.argv[2]));
}
