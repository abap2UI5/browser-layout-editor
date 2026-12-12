#!/usr/bin/env node
/*
 * vendor-linter - copies the abap2UI5 linter's chain writer into the
 * designer, where src/abap.js writes the view_display chain with it.
 *
 *   lib/chain-write.mjs -> src/vendor/linter/chain-write.mjs
 *   lib/builders.mjs    -> src/vendor/linter/builders.mjs   (its one import)
 *
 * The writer is the linter's (`@abap2ui5/linter/chain-write`): the layout a
 * chain is written in is the layout its `chain-house-layout` rule checks, and
 * the playground, the VS Code extension and this designer write with the one
 * implementation. It is COPIED, not imported from node_modules, because the
 * designer is static files without a build step - the browser loads src/ as
 * it is, and a package name is nothing it can resolve.
 *
 * Copied UNCHANGED, and copied from the INSTALLED package - the
 * @abap2ui5/linter package.json pins and `npm ci` puts into node_modules -
 * so the copy is the pinned release's by construction, and the weekly
 * bump-linter.yaml re-vendors in the same PR that moves the pin. (It used to
 * read a linter checkout at a commit; the bump had none, so every bump whose
 * writer had changed went red on test/vendor.test.mjs and never landed.)
 * A change goes upstream first, is released, and the pin moves.
 *
 *   node tools/vendor-linter.mjs           copy from node_modules, record
 *   node tools/vendor-linter.mjs --check   the copies still hash to
 *        src/vendor/linter/source.json and are the installed release's
 *        files (offline; test/vendor.test.mjs runs the same check)
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE = '@abap2ui5/linter';
const INSTALLED = path.join(ROOT, 'node_modules', ...PACKAGE.split('/'));
const VENDOR_DIR = 'src/vendor/linter';
const RECORD = `${VENDOR_DIR}/source.json`;
const MODULES = {
  'lib/chain-write.mjs': `${VENDOR_DIR}/chain-write.mjs`,
  'lib/builders.mjs': `${VENDOR_DIR}/builders.mjs`,
};

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

const header = (from, version) =>
  '/*\n' +
  ` * VENDORED - do not edit. ${PACKAGE} ${version} ${from},\n` +
  ' * copied unchanged by tools/vendor-linter.mjs.\n' +
  ' * Change it upstream, then move the pin and vendor it again.\n' +
  ' */\n';

function fail(message) {
  console.error(`vendor-linter: ${message}`);
  process.exit(1);
}

/** The installed release: its version, and the pin package.json names. */
function installed() {
  const manifest = path.join(INSTALLED, 'package.json');
  if (!fs.existsSync(manifest)) fail(`${PACKAGE} is not installed - run \`npm ci\` first`);
  const { version } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  const own = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const pin = own.devDependencies?.[PACKAGE] ?? own.dependencies?.[PACKAGE];
  if (pin !== version) {
    fail(`node_modules holds ${PACKAGE} ${version}, package.json pins ${pin} - run \`npm ci\` first`);
  }
  return version;
}

/** Every vendored file, path -> content, from the installed release. */
function build(version) {
  const files = {};
  for (const [from, to] of Object.entries(MODULES)) {
    const source = path.join(INSTALLED, from);
    if (!fs.existsSync(source)) fail(`${PACKAGE} ${version} has no ${from}`);
    files[to] = header(from, version) + fs.readFileSync(source, 'utf8').replace(/\r\n/g, '\n');
  }
  return files;
}

function check() {
  const record = JSON.parse(fs.readFileSync(path.join(ROOT, RECORD), 'utf8'));
  const drifted = Object.entries(record.files).filter(
    ([to, { sha256: want }]) => sha256(fs.readFileSync(path.join(ROOT, to), 'utf8')) !== want,
  );
  if (drifted.length > 0) {
    fail(`${drifted.map(([to]) => to).join(', ')} no longer match ${RECORD} - edited by hand?`);
  }
  const version = installed();
  if (record.version !== version) {
    fail(`the copies are ${PACKAGE} ${record.version}, the pin is ${version} - run \`node tools/vendor-linter.mjs\``);
  }
  const want = build(version);
  const differ = Object.keys(want).filter((to) => fs.readFileSync(path.join(ROOT, to), 'utf8') !== want[to]);
  if (differ.length > 0) {
    fail(`${differ.join(', ')} differ from ${PACKAGE} ${version} in node_modules - run \`node tools/vendor-linter.mjs\``);
  }
  console.log(`vendor-linter: ${Object.keys(record.files).length} copies match ${PACKAGE} ${version}`);
}

function vendor() {
  const version = installed();
  const files = build(version);
  for (const [to, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(ROOT, to)), { recursive: true });
    fs.writeFileSync(path.join(ROOT, to), text);
  }
  const record = {
    note: `What tools/vendor-linter.mjs copied from the installed ${PACKAGE}, at which version, and the sha256 of every file it wrote. Generated - do not edit.`,
    package: PACKAGE,
    version,
    files: Object.fromEntries(
      Object.entries(MODULES).map(([from, to]) => [to, { from, sha256: sha256(files[to]) }]),
    ),
  };
  fs.writeFileSync(path.join(ROOT, RECORD), `${JSON.stringify(record, null, 2)}\n`);
  console.log(`vendor-linter: ${Object.keys(files).length} modules from ${PACKAGE} ${version}`);
}

const args = process.argv.slice(2);
if (args.includes('--check')) {
  check();
} else if (args.length > 0) {
  console.error('usage: node tools/vendor-linter.mjs [--check]   (copies from the installed package)');
  process.exit(2);
} else {
  vendor();
}
