import { useEffect } from 'react';
import markup from './home.markup.html?raw';
import './home.css';
// Home is the only page with motion graphics — import here so its ~116KB of
// CSS code-splits into the home chunk instead of loading on every route.
import '@/styles/motion-graphics.css';
import { PageShell } from '@/components/PageShell/PageShell';
import { initHome } from './initHome';

/** Home — / */
export function HomePage() {
  useEffect(() => {
    initHome();
  }, []);
  return <PageShell rootClass="home-root" markup={markup} background="#000000" footer />;
}
