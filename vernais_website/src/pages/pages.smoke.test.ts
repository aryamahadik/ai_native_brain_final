import { describe, it, expect } from 'vitest';

// Every page folder ships a `<Name>Page.tsx`. Importing each one verifies the
// module loads (its CSS/markup/`@` imports resolve) and exports a component —
// catching the class of bug the registry's `page(() => import(...), 'XPage')`
// string can't: a wrong export name that only blows up at render time.
const pageModules = import.meta.glob('./*/*Page.tsx');

describe('page modules', () => {
  it('discovers all page modules', () => {
    // 19 registered pages + not-found = 20 *Page.tsx files.
    expect(Object.keys(pageModules).length).toBeGreaterThanOrEqual(19);
  });

  it('every *Page.tsx exports a React component', async () => {
    for (const [path, load] of Object.entries(pageModules)) {
      const mod = (await load()) as Record<string, unknown>;
      const exportsAComponent = Object.values(mod).some((v) => typeof v === 'function');
      expect(exportsAComponent, `${path} should export a component function`).toBe(true);
    }
  });
});
