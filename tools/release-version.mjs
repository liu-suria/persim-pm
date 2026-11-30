import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const [action = 'check', value] = process.argv.slice(2);
if (!['check', 'set', 'image'].includes(action)) throw Error('Use check, set <version>, or image');
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const saveJson = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
const manifest = readJson('package.json');
const version = action === 'set' ? value : manifest.version;
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw Error('Expected a release version such as 1.2.4');
const lock = readJson('package-lock.json');
const modules = ['', ...manifest.workspaces].map(dir => {
  const path = dir ? dir + '/package.json' : 'package.json';
  const locked = lock.packages[dir];
  if (!locked) throw Error('Missing workspace in package-lock.json: ' + path);
  return { path, data: dir ? readJson(path) : manifest, locked };
});
const composePath = 'docker-compose.yml';
const compose = readFileSync(composePath, 'utf8');
const image = /^    image: persim-pm:(\d+\.\d+\.\d+)$/m;
if (!image.test(compose)) throw Error('Missing Persim image tag in ' + composePath);
if (action === 'set') {
  for (const {path, data, locked} of modules) {
    data.version = locked.version = version;
    saveJson(path, data);
  }
  lock.version = version;
  saveJson('package-lock.json', lock);
  writeFileSync(composePath, compose.replace(image, '    image: persim-pm:' + version));
} else {
  for (const {path, data, locked} of modules) {
    if (data.version !== version || locked.version !== version) throw Error('Version mismatch for ' + path);
  }
  if (lock.version !== version || compose.match(image)[1] !== version) throw Error('Lockfile or Compose version mismatch');
  if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== 'v' + version)
    throw Error('Git tag does not match package version ' + version);
}
if (action === 'image') {
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], {encoding:'utf8'}).trim();
  if (execFileSync('git', ['status', '--porcelain'], {encoding:'utf8'}).trim())
    throw Error('Commit the source changes before building a revision-labelled release image');
  execFileSync('docker', ['compose', 'build', '--build-arg', 'SOURCE_REVISION=' + sha, 'persim'], {stdio:'inherit'});
}
console.log('persim-pm ' + version);
