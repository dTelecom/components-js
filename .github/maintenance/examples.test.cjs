'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { separate } = require('./examples.cjs');
const { check } = require('./yarn.cjs');

const example = 'examples/demo';
const policy = { privateExamples: { [example]: 'demo' }, requiredWorkspaces: ['packages/*', 'tooling/*'] };
const lock = {
  'parent@1': { version: '1.0.0', dependencies: { child: '^1' } },
  'child@^1': { version: '1.0.0' },
  'child@2': { version: '2.0.0' },
};
const issue = version => ({
  package: { name: 'child', version },
  vulnerabilities: [{ id: 'GHSA-test' }],
});

function fixture(t, changes = {}) {
  const cwd = process.cwd();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'example-scope-'));
  t.after(() => {
    process.chdir(cwd);
    fs.rmSync(temp, { recursive: true, force: true });
  });
  process.chdir(temp);
  const manifests = {
    '.': { name: 'root', private: true, workspaces: ['examples/*', 'packages/*', 'tooling/*'] },
    [example]: { name: 'demo', private: true, dependencies: { parent: '1' } },
    'packages/sdk': { name: 'sdk' },
    'tooling/build': { name: 'build', private: true },
  };
  for (const [dir, pkg] of Object.entries(manifests)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(dir + '/package.json', JSON.stringify({ ...pkg, ...changes[dir] }));
  }
  fs.writeFileSync('yarn.lock', '');
}

test('a new example-only advisory warns, preserving the original report', t => {
  fixture(t);
  const rows = [issue('1.0.0')];
  const warnings = [];
  assert.deepEqual(separate(rows, lock, policy, w => warnings.push(w)), []);
  assert.deepEqual(rows, [issue('1.0.0')]);
  assert.match(warnings[0], /examples\/demo.*child@1.0.0.*GHSA-test/);
  assert.deepEqual(separate(rows, lock, { ...policy, privateExamples: {} }), rows);
});

for (const [dir, group] of [['.', 'devDependencies'], ['packages/sdk', 'dependencies'],
  ['packages/sdk', 'optionalDependencies'], ['tooling/build', 'devDependencies']]) {
  test(dir + ' ' + group + ' keeps the shared version blocking', t => {
    fixture(t, { [dir]: { [group]: { child: '^1' } } });
    const rows = [issue('1.0.0')];
    const sdk = separate(rows, lock, policy, assert.fail);
    assert.deepEqual(sdk, rows);
    assert.throws(() => check(sdk, { findings: {} }), /Unreviewed finding/);
  });
}

test('scope is specific to the resolved version', t => {
  fixture(t, { 'packages/sdk': { dependencies: { child: '2' } } });
  assert.deepEqual(separate([issue('1.0.0'), issue('2.0.0')], lock, policy, () => {}), [issue('2.0.0')]);
});

for (const change of [{ private: false }, { name: 'renamed' }]) {
  test('cannot trust a changed example ' + JSON.stringify(change), t => {
    fixture(t, { [example]: change });
    assert.throws(() => separate([issue('1.0.0')], lock, policy), /Review workspace/);
  });
}

test('removing SDK workspaces from the graph cannot turn a shared finding into a warning', t => {
  fixture(t, { '.': { workspaces: ['examples/*'] }, 'packages/sdk': { dependencies: { child: '^1' } } });
  assert.throws(() => separate([issue('1.0.0')], lock, policy), /Missing SDK workspace/);
});

test('a reference to a private workspace cannot hide an SDK dependency', t => {
  fixture(t, { 'packages/sdk': { dependencies: { demo: '*' } } });
  assert.throws(() => separate([issue('1.0.0')], lock, policy), /referenced as a dependency/);
});

test('SDK peer exposure and missing graph paths fail closed', t => {
  fixture(t, { 'packages/sdk': { peerDependencies: { child: '*' } } });
  assert.throws(() => separate([issue('1.0.0')], lock, policy), /peer exposure/);
  const orphan = issue('1.0.0');
  orphan.package.name = 'orphan';
  assert.throws(() => separate([orphan], lock, policy), /No dependency path/);
});
