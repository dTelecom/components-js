'use strict';

// Called only by the maintenance scan. No application or SDK code is loaded.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { recheck, report } = require('./upstream.cjs');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

function trace(lock, targets) {
  const root = read('package.json');
  const manifests = new Map([['.', root]]);
  for (const pattern of root.workspaces || []) {
    assert(/^[\w-]+\/\*$/.test(pattern), 'Review new workspace layout');
    const parent = pattern.slice(0, -2);
    for (const child of fs.readdirSync(parent)) {
      const dir = path.join(parent, child);
      const file = path.join(dir, 'package.json');
      if (fs.existsSync(file)) manifests.set(dir, read(file));
    }
  }
  const local = new Set([...manifests.values()].map(m => m.name));
  const paths = new Map([...targets].map(id => [id, new Set()]));
  function visit(edges, trail, ancestors) {
    for (const [name, range] of Object.entries(edges || {})) {
      const key = name + '@' + range;
      const pkg = lock[key];
      if (!pkg && local.has(name)) continue;
      assert(pkg?.version, 'Unresolved ' + key);
      const id = name + '@' + pkg.version;
      if (ancestors.has(key)) continue;
      const next = trail + ' → ' + id;
      paths.get(id)?.add(next);
      ancestors.add(key);
      visit(pkg.dependencies, next, ancestors);
      visit(pkg.optionalDependencies, next, ancestors);
      ancestors.delete(key);
    }
  }
  for (const [dir, pkg] of manifests) {
    for (const group of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      if (dir.startsWith('examples/')) assert.equal(pkg.private, true);
      visit(pkg[group], dir + ' ' + group, new Set());
    }
    for (const name of Object.keys(pkg.peerDependencies || {})) {
      for (const id of targets) assert(!id.startsWith(name + '@'), 'New peer exposure ' + name);
    }
  }
  return paths;
}

function check(rows, policy, parser, lookup, now = new Date()) {
  const found = new Map();
  for (const { package: pkg, vulnerabilities = [], groups = [] } of rows) {
    const id = pkg.name + '@' + pkg.version;
    for (const v of vulnerabilities) {
      const record = policy.findings[id];
      const known = record?.advisories[v.id];
      assert(known, 'Unreviewed finding ' + id + ' ' + v.id);
      const group = groups.find(g => g.ids.includes(v.id));
      assert(group && group.max_severity && Number(group.max_severity) <= known.score, 'Review severity of ' + v.id);
      assert.deepEqual(group.aliases.slice().sort(), known.aliases, 'Review changed aliases for ' + v.id);
      assert(!v.withdrawn && v.modified === known.modified, 'Review changed advisory ' + v.id);
      if (!found.has(id)) found.set(id, new Set());
      found.get(id).add(v.id);
    }
  }
  if (!found.size) return;
  assert(now.toISOString().slice(0, 10) < policy.reviewBy, 'Reassess expired upstream evidence');
  const parsed = parser.parse(fs.readFileSync('yarn.lock', 'utf8'));
  assert.equal(parsed.type, 'success');
  const paths = trace(parsed.object, found.keys());
  const watches = new Set();
  for (const [id, advisories] of found) {
    const record = policy.findings[id];
    const actual = [...paths.get(id)].sort();
    assert(actual.length, 'No dependency path to ' + id);
    for (const route of actual) assert(record.paths.includes(route), 'Unreviewed path ' + route);
    for (const watch of record.watch) watches.add(watch);
    const links = [...advisories].map(a => '[' + a + '](https://github.com/advisories/' + a + ')');
    report(record.scope + ' · ' + advisories.size + ' matches · ' + id + ' · ' + record.reason + ' · ' + links.join(' ') +
      ' · ' + policy.owner + ' review by ' + policy.reviewBy);
  }
  recheck([...watches].flatMap(key => policy.upstream[key]), lookup);
}

module.exports = { check, trace };
if (require.main === module) {
  const [file, parser] = process.argv.slice(2);
  const rows = read(file).results[0].packages;
  check(rows, read(path.join(__dirname, 'reviews.json')), parser && require(parser));
  // A PR can remove obsolete records but cannot use its own records as approval.
  if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
    const proposed = '.github/maintenance/reviews.json';
    const current = new Set(rows.flatMap(row => (row.vulnerabilities || []).map(
      v => row.package.name + '@' + row.package.version + ':' + v.id)));
    for (const [pkg, review] of Object.entries(read(proposed).findings)) {
      for (const id of Object.keys(review.advisories)) {
        assert(current.has(pkg + ':' + id), 'Retire resolved review ' + pkg + ' ' + id);
      }
    }
  }
}
