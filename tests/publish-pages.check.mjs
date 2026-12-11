// scripts/publish-pages against a scratch repository whose origin is a local
// bare repository, with a fake gh that records its calls and answers as
// GitHub would before and after Pages is turned on. Nothing reaches GitHub.
// Run with PUBLISH_PAGES set to the script.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = process.env.PUBLISH_PAGES;
assert.ok(script, 'PUBLISH_PAGES must name scripts/publish-pages');

// No global or system git configuration (hooks, identities) leaks in.
const gitEnv = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid' };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: { ...process.env, ...gitEnv } }).toString().trim();

async function sandbox() {
  const dir = await mkdtemp(join(tmpdir(), 'publish-pages-'));
  const repo = join(dir, 'repo'), remote = join(dir, 'remote.git'), site = join(dir, 'site'), bin = join(dir, 'bin');
  for (const d of [repo, site, bin]) await mkdir(d);
  git(dir, 'init', '-q', '--bare', remote);
  git(repo, 'init', '-q', '-b', 'master');
  await writeFile(join(repo, 'README.md'), 'project');
  git(repo, 'add', 'README.md');
  git(repo, 'commit', '-q', '-m', 'first');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'second');
  git(repo, 'remote', 'add', 'origin', remote);
  // What is published must already be on origin, where the push gate let
  // it through with its test evidence.
  git(repo, 'push', '-q', 'origin', 'master');
  await writeFile(join(site, 'index.html'), 'page');
  await writeFile(join(site, 'executor.wasm'), 'wasm');
  await mkdir(join(site, 'icons'));
  await writeFile(join(site, 'icons', '192.png'), 'png');
  // gh: `api repos/R/pages` fails until a POST creates it.
  await writeFile(join(bin, 'gh'), `#!/bin/sh
printf '%s\\n' "$*" >> "${dir}/gh.log"
case "$*" in
  *'-X POST repos/'*'/pages'*) touch "${dir}/pages-on"; echo '{}' ;;
  'api repos/'*'/pages'*) [ -f "${dir}/pages-on" ] || { echo 'Not Found (HTTP 404)' >&2; exit 1; }
                          echo 'https://owner.github.io/repo/' ;;
  *) echo "unexpected gh call" >&2; exit 9 ;;
esac
`);
  await chmod(join(bin, 'gh'), 0o755);
  const run = (args = []) => {
    const result = spawnSync('bash', [script, ...args], { cwd: repo, encoding: 'utf8',
      env: { ...process.env, ...gitEnv, PATH: `${bin}:${process.env.PATH}`,
             WASMAC_PAGES_SITE: site, WASMAC_PAGES_REPO: 'owner/repo' } });
    return { code: result.status, out: result.stdout, err: result.stderr };
  };
  const ghCalls = async () => (await readFile(join(dir, 'gh.log'), 'utf8').catch(() => '')).split('\n').filter(Boolean);
  const published = () => {
    const tip = spawnSync('git', ['rev-parse', '-q', '--verify', 'refs/heads/gh-pages'],
                          { cwd: remote, encoding: 'utf8', env: { ...process.env, ...gitEnv } }).stdout.trim();
    return tip || null;
  };
  return { repo, remote, site, run, ghCalls, published };
}

test('publishes exactly the site, labeled with the build revision, and turns Pages on', async () => {
  const box = await sandbox();
  const result = box.run();
  assert.equal(result.code, 0, result.err);
  const tip = box.published();
  assert.ok(tip, 'gh-pages reached the remote');
  assert.deepEqual(git(box.remote, 'ls-tree', '-r', '--name-only', tip).split('\n').sort(),
    ['.nojekyll', 'executor.wasm', 'icons/192.png', 'index.html']);
  const head = git(box.repo, 'rev-parse', 'HEAD');
  assert.equal(git(box.remote, 'log', '-1', '--format=%s', tip), `Site r2-${head.slice(0, 6)}`);
  assert.match(git(box.remote, 'log', '-1', '--format=%b', tip), new RegExp(head));
  assert.deepEqual(await box.ghCalls(), ['api repos/owner/repo/pages --jq .html_url',
    'api -X POST repos/owner/repo/pages -f source[branch]=gh-pages -f source[path]=/',
    'api repos/owner/repo/pages --jq .html_url']);
  assert.match(result.out, /https:\/\/owner\.github\.io\/repo\//);
});

test('a changed site becomes the next commit; an unchanged one is not published again', async () => {
  const box = await sandbox();
  assert.equal(box.run().code, 0);
  const first = box.published();
  const again = box.run();
  assert.equal(again.code, 0, again.err);
  assert.equal(box.published(), first);
  assert.match(again.out, /already published/);
  await writeFile(join(box.site, 'index.html'), 'page, changed');
  assert.equal(box.run().code, 0);
  const second = box.published();
  assert.notEqual(second, first);
  assert.equal(git(box.remote, 'rev-parse', `${second}^`), first);
  assert.equal(git(box.remote, 'show', `${second}:index.html`), 'page, changed');
});

test('a dry run and a dirty checkout push nothing', async () => {
  const box = await sandbox();
  const dry = box.run(['--dry-run']);
  assert.equal(dry.code, 0, dry.err);
  assert.equal(box.published(), null);
  assert.deepEqual(await box.ghCalls(), []);
  await writeFile(join(box.repo, 'README.md'), 'edited, not committed');
  const dirty = box.run();
  assert.equal(dirty.code, 1);
  assert.match(dirty.err, /Commit/);
  assert.equal(box.published(), null);
  assert.equal(box.run(['--bogus']).code, 2);
});

test('refuses to publish a commit that origin does not have', async () => {
  const box = await sandbox();
  git(box.repo, 'commit', '-q', '--allow-empty', '-m', 'not pushed');
  const result = box.run();
  assert.equal(result.code, 1);
  assert.match(result.err, /Push .* first/);
  assert.equal(box.published(), null);
  assert.deepEqual(await box.ghCalls(), []);
});
