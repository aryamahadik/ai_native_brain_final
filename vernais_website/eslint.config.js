import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'node_modules'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },
  {
    // Imperative animation code ported verbatim from the original site — hold it
    // to a looser bar than app code (it is DOM-building glue, not product logic).
    files: ['src/pages/**/init*.ts'],
    rules: {
      '@typescript-eslint/ban-ts-comment': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      'no-empty': 'off',
      'prefer-const': 'off',
      'no-cond-assign': 'off',
    },
  },
  {
    // Node-run build/tooling scripts.
    files: ['scripts/**/*.{js,mjs,cjs}'],
    languageOptions: { globals: globals.node },
  },
  {
    /* APP CODE IS BROWSER-ONLY, and now nothing else says so.
       `@types/node` had to be declared for the test files (they read the built output from disk), but
       declaring it makes Node's globals typecheck EVERYWHERE — so `process.env.FOO` in a component
       would compile cleanly and then be undefined in the browser, which the compiler used to catch.
       This rule is the replacement for what the type system stopped enforcing. Vite's own env is
       `import.meta.env`. Tests and scripts are exempt below; they really do run in Node. */
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'process', message: 'App code runs in the browser. Use import.meta.env.' },
        { name: 'Buffer', message: 'App code runs in the browser — Buffer does not exist there.' },
        { name: '__dirname', message: 'App code runs in the browser.' },
        { name: '__filename', message: 'App code runs in the browser.' },
      ],
    },
  },
  {
    // Test files legitimately read the build output off disk.
    files: ['src/**/*.test.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
);
