// Register a require() hook that transpiles JSX with Next's vendored babel.
const babel = require('next/dist/compiled/babel/core');
const presetReact = require('next/dist/compiled/babel/preset-react');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ROOT = '/Users/aryamahadik/Documents/final_ai_brain/frontend';

// map the '@/lib/x' alias like next.config does
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, ...rest) {
  if (req.startsWith('@/')) req = path.join(ROOT, req.slice(2));
  return origResolve.call(this, req, ...rest);
};

require.extensions['.js'] = function (mod, filename) {
  let src = fs.readFileSync(filename, 'utf8');
  if (filename.includes('node_modules')) return mod._compile(src, filename);
  const out = babel.transformSync(src, {
    filename,
    presets: [[presetReact, { runtime: 'classic' }]],
    plugins: [require('next/dist/compiled/babel/plugin-transform-modules-commonjs')],
    configFile: false, babelrc: false,
  });
  mod._compile(out.code, filename);
};
