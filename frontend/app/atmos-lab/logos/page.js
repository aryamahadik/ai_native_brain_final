'use client';
// /atmos-lab/logos — dev preview: render every integration logo MULTIPLE times to prove the gradient-id
// fix (Jira/Confluence/Teams are polychrome via url(#gradient) — duplicate static ids used to break them).
import React, { useState } from 'react';
import { AtmosProvider, BrandLogo } from '../../../components/atmos-ui';
import { INTEGRATION_SLUGS } from '../../../lib/integrationLogos';

export default function LogosPreview() {
  const [theme, setTheme] = useState('light');
  React.useEffect(() => { document.documentElement.setAttribute('data-theme', theme); }, [theme]);
  return (
    <AtmosProvider>
      <div style={{ padding: 32 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 24 }}>
          <strong style={{ fontSize: 18 }}>Integration logos</strong>
          <button onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            style={{ fontSize: 12, padding: '4px 10px', border: '1px solid var(--hairline)', borderRadius: 6, background: 'transparent', color: 'var(--text-2)', cursor: 'pointer' }}>{theme}</button>
        </div>
        {/* THREE full rows — rendering each logo 3× forces the duplicate-id case that used to break it */}
        {[0, 1, 2].map((row) => (
          <div key={row} style={{ display: 'grid', gridTemplateColumns: 'repeat(9, 1fr)', gap: 20, marginBottom: 22 }}>
            {INTEGRATION_SLUGS.map((s) => (
              <div key={s + row} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                <BrandLogo slug={s} size={40} />
                <span style={{ fontSize: 10, color: 'var(--text-3)' }}>{s}</span>
              </div>
            ))}
          </div>
        ))}
        {/* the three gradient logos, large + repeated, the exact failure case */}
        <div style={{ marginTop: 32, display: 'flex', gap: 40, alignItems: 'center' }}>
          {['jira', 'confluence', 'teams'].map((s) => (
            <div key={s} style={{ display: 'flex', gap: 10 }}>
              {[0, 1, 2, 3].map((i) => <BrandLogo key={i} slug={s} size={64} />)}
            </div>
          ))}
        </div>
      </div>
    </AtmosProvider>
  );
}
