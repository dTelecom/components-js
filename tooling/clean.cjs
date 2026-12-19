const { rmSync } = require('node:fs');
const { relative, resolve } = require('node:path');

// Only remove known build outputs in the workspace running this script.
const workspace = relative(resolve(__dirname, '..'), process.cwd()).replaceAll('\\', '/');
const outputs = new Map([
  ['packages/core', ['dist']],
  ['packages/react', ['dist']],
  ['packages/styles', ['.temp', 'dist']],
  ['tooling/docs-gen', ['generated']],
  ['tooling/props-docs', ['dist']],
]).get(workspace);

if (!outputs) throw new Error('Unexpected cleanup workspace');
if (process.argv[2] === '--cache') outputs.push('.turbo');
for (const output of outputs) {
  rmSync(output, { recursive: true, force: true, maxRetries: 3 });
}
