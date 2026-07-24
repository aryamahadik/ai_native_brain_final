// Syntax check for edited JS/JSX files: node .swccheck.js <file...>
// Run from the `frontend/` directory. Exit 0 = all parse, 1 = a parse error (printed).
const fs = require('fs');
const { transform } = require('next/dist/build/swc');
const files = process.argv.slice(2);
(async () => {
  let bad = 0;
  for (const f of files) {
    try {
      await transform(fs.readFileSync(f, 'utf8'), {
        filename: f,
        jsc: { parser: { syntax: 'ecmascript', jsx: true }, target: 'es2022' },
      });
      console.log('OK   ' + f);
    } catch (e) {
      bad++;
      console.log('FAIL ' + f + '\n' + String(e.message || e).slice(0, 1200));
    }
  }
  process.exit(bad ? 1 : 0);
})();
