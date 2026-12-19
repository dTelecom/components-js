const fs = require('node:fs');
const path = require('node:path');
const { paramCase } = require('param-case');
const postcss = require('postcss');
const modules = require('postcss-modules');
const sass = require('sass');

// Use CSS Modules exports to include keyframes and nested selectors, just like the public types.
async function exportedNames(file) {
  const css = file.endsWith('.scss') ? sass.compile(file).css : fs.readFileSync(file, 'utf8');
  let names;
  const plugin = modules({
    getJSON(_, tokens) {
      names = Object.keys(tokens).map((token) => paramCase(token));
    },
  });
  await postcss([plugin]).process(css, { from: file, map: false });
  return [...new Set(names)].sort((a, b) => a.localeCompare(b, 'en'));
}

function declaration(names, type) {
  const fields = names.map((name) => {
    const key = /^[a-z][a-z0-9]*$/.test(name) ? name : `'${name}'`;
    return `  ${key}: string;`;
  });
  return `export type Styles = {
${fields.join('\n')}
};

export type ${type} = keyof Styles;

declare const styles: Styles;

export default styles;
`;
}

async function generate(mode) {
  if (mode !== 'prefixed' && mode !== 'unprefixed') {
    throw new Error('Expected prefixed or unprefixed');
  }
  const prefixed = mode === 'prefixed';
  const input = path.join(__dirname, prefixed ? 'dist' : 'scss');
  const output = path.join(__dirname, 'dist', prefixed ? 'types' : 'types_unprefixed');
  const extension = prefixed ? '.css' : '.scss';
  const type = prefixed ? 'ClassNames' : 'UnprefixedClassNames';

  for (const relative of fs.readdirSync(input, { recursive: true })) {
    if (!relative.endsWith(extension)) continue;
    const names = await exportedNames(path.join(input, relative));
    if (!names.length) continue;
    const target = path.join(output, relative + '.d.ts');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, declaration(names, type));
  }
}

generate(process.argv[2]).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
