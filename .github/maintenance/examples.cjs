'use strict';

// Scope maintenance checks only. Keep the original OSV report for uploads.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { trace } = require('./yarn.cjs');
const { report } = require('./upstream.cjs');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const key = row => row.package.name + '@' + row.package.version;

function separate(rows, lock, { privateExamples, requiredWorkspaces }, warn = report) {
  // The trusted policy fixes both the workspace location and package identity.
  const root = read('package.json');
  for (const pattern of requiredWorkspaces) {
    assert(root.workspaces.includes(pattern), 'Missing SDK workspace pattern ' + pattern);
  }

  // Yarn omits links to local workspaces from the lockfile. A reference to
  // an example from a build tool or SDK would invalidate its isolation.
  const allowed = new Set();
  const localNames = new Set(Object.values(privateExamples));
  function checkEdges(pkg) {
    for (const group of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
      for (const name of Object.keys(pkg[group] || {})) {
        assert(!localNames.has(name), 'Private example referenced as a dependency: ' + name);
      }
    }
  }
  checkEdges(root);
  for (const pattern of root.workspaces) {
    assert(/^[\w-]+\/\*$/.test(pattern), 'Review new workspace layout');
    const parent = pattern.slice(0, -2);
    for (const child of fs.readdirSync(parent)) {
      const dir = parent + '/' + child;
      const file = dir + '/package.json';
      if (!fs.existsSync(file)) continue;
      assert(/^[\w.-]+$/.test(child), 'Review workspace name ' + child);
      const manifest = read(file);
      if (Object.hasOwn(privateExamples, dir)) {
        assert(parent === 'examples' && manifest.private === true &&
          manifest.name === privateExamples[dir], 'Review workspace ' + dir);
        allowed.add(dir);
      }
      checkEdges(manifest);
    }
  }
  for (const pkg of Object.values(lock)) checkEdges(pkg);

  const affected = new Set(rows.filter(r => r.vulnerabilities?.length).map(key));
  const paths = trace(lock, affected);
  return rows.filter(row => {
    if (!row.vulnerabilities?.length) return true;
    const id = key(row);
    const routes = [...paths.get(id)];
    assert(routes.length, 'No dependency path to ' + id);
    const owners = new Set(routes.map(route => route.split(' ')[0]));
    if (![...owners].every(dir => allowed.has(dir))) return true;
    const links = row.vulnerabilities.map(({ id }) => {
      assert(/^[a-zA-Z0-9._-]+$/.test(id), 'Invalid advisory ID');
      return '[' + id + '](https://osv.dev/vulnerability/' + id + ')';
    });
    warn('Private example only · ' + [...owners].join(', ') + ' · ' + id + ' · ' +
      links.length + ' matches · ' + links.join(' '));
    return false;
  });
}

module.exports = { separate };
if (require.main === module) {
  const [file, parser, output] = process.argv.slice(2);
  const scan = read(file);
  const parsed = require(parser).parse(fs.readFileSync('yarn.lock', 'utf8'));
  assert.equal(parsed.type, 'success');
  const result = scan.results[0];
  const count = rows => rows.reduce((total, row) => total + (row.vulnerabilities?.length || 0), 0);
  const total = count(result.packages);
  result.packages = separate(result.packages, parsed.object, require('./reviews.json'));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const sdk = count(result.packages);
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      '\nSDK and tooling matches: ' + sdk + '. Private example matches: ' +
      (total - sdk) + '. Full report: locked-dependencies.\n\n');
  }
  fs.writeFileSync(output, JSON.stringify(scan));
}
