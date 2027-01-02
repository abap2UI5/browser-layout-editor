// The tooling and the workflows around the editor: what a broken one would
// hide is that nothing was checked, or that the site lacks a file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { get } from 'node:http';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../tools/serve.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => readFile(join(root, file), 'utf8');

test('pages.yaml publishes every file the editor loads', async () => {
  const copied = /^\s*cp -r (.+) _site\/$/m.exec(await read('.github/workflows/pages.yaml'))[1].split(' ');
  const html = (await Promise.all(['index.html', 'preview.html'].map(read))).join('\n');
  const css = await read('styles.css');
  const used = ['index.html', 'preview.html', 'src/preview/init.js',
    ...[...html.matchAll(/(?:href|src)="(?!https?:|#|')([^"]+)"/g)].map((m) => m[1]),
    ...[...css.matchAll(/url\("?(?!data:)([^")]+)/g)].map((m) => m[1])];
  for (const file of used) {
    assert.ok(copied.includes(file.split('/')[0]), `${file} is not on the site`);
    await stat(join(root, file));
  }
});

test('pages.yaml waits for the workflow that tests main', async () => {
  const waits = /workflows: \[(.+)\]/.exec(await read('.github/workflows/pages.yaml'))[1];
  const tests = await read('.github/workflows/test.yaml');
  assert.equal(/^name: (.+)$/m.exec(tests)[1], waits);
  assert.match(tests, /^ {2}push:\n {4}branches: \[main\]$/m);
});

test('every action of a workflow is pinned to a commit', async () => {
  for (const file of await readdir(join(root, '.github/workflows'))) {
    const uses = [...(await read(`.github/workflows/${file}`)).matchAll(/^\s*(?:- )?uses: (.+)$/gm)].map((m) => m[1]);
    for (const u of uses) assert.match(u, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, file);
  }
});

test('a test.only left in a browser test fails in CI', () => {
  const forbids = (CI) => execFileSync(process.execPath, ['--input-type=module', '-e', "import c from './playwright.config.mjs'; console.log(c.forbidOnly)"], { cwd: root, encoding: 'utf8', env: { ...process.env, CI } }).trim();
  assert.equal(forbids('true'), 'true');
  assert.equal(forbids(''), 'false');
});

test('the development server: the app, the trees, nothing beside or hidden', async () => {
  const tree = await mkdtemp(join(tmpdir(), 'ui5-tree-'));
  await writeFile(join(tree, 'sap-ui-core.js'), '//');
  process.env.UI5_RESOURCES_MyTree = tree;
  const server = await startServer();
  // the path as it is: fetch( ) would resolve its dots
  const status = (path) => new Promise((ok, fail) => {
    get({ host: '127.0.0.1', port: server.address().port, path, agent: false }, (res) => { res.resume(); ok(res.statusCode); }).on('error', fail);
  });
  try {
    for (const path of ['/', '/index.html?ui5=1.71', '/ui5/mytree/resources/sap-ui-core.js', '/ui5/MyTree/resources/sap-ui-core.js']) assert.equal(await status(path), 200, path);
    for (const path of ['/nope', '/src', '/%', '/%00', '/.github/dependabot.yml', '/%2egitignore', '/..%2f..%2fetc%2fpasswd', '/ui5/mytree/resources/..%2f..%2fetc%2fpasswd', '/ui5/constructor/resources/x']) assert.equal(await status(path), 404, path);
  } finally {
    delete process.env.UI5_RESOURCES_MyTree;
    server.close();
    await rm(tree, { recursive: true, force: true });
  }
});

test('a UI5 tree broken off half way is not taken for there', { skip: process.platform === 'win32' && 'the npm stand-in is a shell script' }, async () => {
  const bin = await mkdtemp(join(tmpdir(), 'npm-'));
  const version = `0.1.${process.pid}`;
  const tree = join(root, '.ui5', version);
  const npm = async (libs) => {
    await writeFile(join(bin, 'npm'), `#!/bin/sh\nfor l in ${libs}; do mkdir -p node_modules/@openui5/$l/src; echo 1 > node_modules/@openui5/$l/src/$l.js; done\necho 1 > node_modules/@openui5/sap.ui.core/src/sap-ui-core.js\n`);
    await chmod(join(bin, 'npm'), 0o755);
  };
  const run = () => execFileSync(process.execPath, ['tools/ui5-trees.mjs', version], { cwd: root, stdio: 'pipe', env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` } });
  try {
    await mkdir(join(root, '.ui5'), { recursive: true });
    // the second package is missing: the copy stops after the first
    await npm('sap.ui.core');
    assert.throws(run);
    await npm('sap.ui.core sap.m sap.ui.layout sap.ui.unified sap.f sap.uxap sap.ui.table themelib_sap_fiori_3 themelib_sap_belize');
    run();
    await stat(join(tree, 'sap-ui-core.js'));
    await stat(join(tree, 'sap.ui.table.js'));
  } finally {
    for (const dir of [bin, tree, join(root, '.ui5', `_pkg-${version}`)]) await rm(dir, { recursive: true, force: true });
  }
});
