import './globals.css';
// atmos-ui design system — scoped verbatim CSS under `.atmos-ui` (generated from
// app 3/css by components/atmos-ui/build-css.mjs) + the one hand-written rule.
import '../components/atmos-ui/styles/atmos.generated.css';
import '../components/atmos-ui/atmos-ui.local.css';
import IconSprite from './IconSprite';
// App-root design-system provider: supplies the atmos-ui overlay host + density +
// theme context to the WHOLE app, so every atmos component that uses an overlay
// (Select/Menu/Modal/Drawer/Toast/DatePicker/PersonCard/FileViewer/Tooltip → useAtmos)
// works in production. Inert for legacy screens (they don't call useAtmos).
import { AtmosProvider } from '../components/atmos-ui';

export const metadata = {
  title: 'AI Brain Chat',
  description: 'Atmosphor — investigate your workspace data',
};

const themeInit = `(function(){try{var t=localStorage.getItem('theme')||'dark';document.documentElement.setAttribute('data-theme',t);}catch(e){document.documentElement.setAttribute('data-theme','dark');}})();`;

export default function RootLayout({ children }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,300..600&family=Space+Grotesk:wght@400;500;600;700&family=Inter:ital,wght@0,300;0,400;0,450;0,500;0,600;0,700;1,400&family=Geist+Mono:wght@400;500&family=IBM+Plex+Mono:wght@400;500&family=Space+Mono:wght@400;700&family=JetBrains+Mono:wght@400;500&display=swap"
          rel="stylesheet"
        />
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
      </head>
      <body>
        <IconSprite />
        <AtmosProvider>{children}</AtmosProvider>
      </body>
    </html>
  );
}
