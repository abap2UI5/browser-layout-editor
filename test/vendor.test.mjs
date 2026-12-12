// The chain writer in src/vendor/linter/ is the abap2UI5 linter's, copied
// unchanged from the installed package (tools/vendor-linter.mjs): the copies
// hash to source.json, and they are the files of the pinned @abap2ui5/linter,
// so the designer writes the layout the linter in package.json checks
// (npm run check:abap). A pin moved without re-vendoring fails here - and
// bump-linter.yaml re-vendors in the bump's own PR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

test('the vendored chain writer hashes to its record and is the installed release\'s', () => {
  execFileSync(process.execPath, ['tools/vendor-linter.mjs', '--check'], { cwd: root, stdio: 'pipe' });
});

test('the vendored chain writer is the pinned linter\'s', () => {
  const record = JSON.parse(readFileSync(`${root}/src/vendor/linter/source.json`, 'utf8'));
  const pin = JSON.parse(readFileSync(`${root}/package.json`, 'utf8')).devDependencies['@abap2ui5/linter'];
  assert.equal(record.package, '@abap2ui5/linter');
  assert.equal(record.version, pin, 'source.json names the release package.json pins - run `node tools/vendor-linter.mjs`');
  for (const [to, { from }] of Object.entries(record.files)) {
    const pinned = `${root}/node_modules/@abap2ui5/linter/${from}`;
    const copy = readFileSync(`${root}/${to}`, 'utf8').replace(/^\/\*\n \* VENDORED[\s\S]*?\*\/\n/, '');
    assert.equal(copy, readFileSync(pinned, 'utf8').replace(/\r\n/g, '\n'), `${to} is ${from} of the pinned linter`);
  }
});
