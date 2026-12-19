const { createRequire } = require('node:module');
const { resolve } = require('node:path');

// Resolve tools from the workspace running this script.
const local = createRequire(resolve('package.json'));
const esbuild = local('esbuild');
const watch = process.argv.includes('--watch');
const entries = Object.keys(local('./package.json').exports).map((subpath) =>
  resolve('src', subpath, 'index.ts'),
);

async function bundle(format) {
  const options = {
    entryPoints: entries,
    outbase: 'src',
    outdir: 'dist',
    outExtension: { '.js': format === 'esm' ? '.mjs' : '.js' },
    format,
    bundle: true,
    packages: 'external',
    platform: 'node',
    target: 'es6',
    sourcemap: true,
    logLevel: 'info',
  };
  if (!watch) return esbuild.build(options);
  const context = await esbuild.context(options);
  await context.watch();
}

async function main() {
  require('./clean.cjs');
  await Promise.all(['cjs', 'esm'].map(bundle));
  if (watch) {
    // Type-only edits can be invisible to the JavaScript dependency graph.
    const ts = local('typescript');
    const host = ts.createWatchCompilerHost('tsconfig.json', { emitDeclarationOnly: true }, ts.sys);
    ts.createWatchProgram(host);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
