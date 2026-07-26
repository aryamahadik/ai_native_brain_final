import './globals.css';
import IconSprite from './IconSprite';
// App-root design-system provider: supplies the atmos-ui overlay host + density +
// theme context to the WHOLE app, so every atmos component that uses an overlay
// (Select/Menu/Modal/Drawer/Toast/DatePicker/PersonCard/FileViewer/Tooltip → useAtmos)
// works in production. Inert for legacy screens (they don't call useAtmos).
import { AtmosProvider } from '../components/atmos-ui';

export const metadata = {
  title: 'AI Brain Chat',
  description: 'Vernais — investigate your workspace data',
  /* Browser-tab icon. Next 15 injects <link rel="icon"> + <link rel="apple-touch-icon"> at build
     time from this field — same asset, same sizes, same declaration as vernais.com's index.html,
     so the marketing site and the product wear the same glyph in every tab. */
  icons: {
    icon: [{ url: '/favicon-32.png', type: 'image/png', sizes: '32x32' }],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
  },
};

const themeInit = `(function(){try{var t=localStorage.getItem('theme')||'light';document.documentElement.setAttribute('data-theme',t);}catch(e){document.documentElement.setAttribute('data-theme','light');}})();`;

// Re-apply the persisted accent colour BEFORE paint (same pattern as themeInit) so a custom
// accent survives a page reload with NO flash — the accent vars are set by JS on <html>, so
// without this they revert to the tokens.css default until Settings mounts (the reload-reset bug).
// Mirrors components/settings/accent.js deriveShades().
const accentInit = `(function(){try{var h=localStorage.getItem('atmos_accent');if(h==='#2f74e0'&&!localStorage.getItem('atmos_accent_explicit')){localStorage.removeItem('atmos_accent');h=null;}if(!h)return;var m=/^#?([a-f\\d]{2})([a-f\\d]{2})([a-f\\d]{2})$/i.exec(h);if(!m)return;var r=parseInt(m[1],16),g=parseInt(m[2],16),b=parseInt(m[3],16);var mx=function(a,z,t){return Math.round(a+(z-a)*t);};var hx=function(n){return n.toString(16).padStart(2,'0');};var a2='#'+hx(mx(r,255,.16))+hx(mx(g,255,.16))+hx(mx(b,255,.16));var lum=(0.2126*r+0.7152*g+0.0722*b)/255;var s=document.documentElement.style;s.setProperty('--accent',h);s.setProperty('--accent-2',a2);s.setProperty('--accent-weak','rgba('+r+','+g+','+b+',.12)');s.setProperty('--accent-line','rgba('+r+','+g+','+b+',.28)');s.setProperty('--on-accent',lum>0.62?'#1a1408':'#ffffff');}catch(e){}})();`;

export default function RootLayout({ children }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          /* the ONE Inter request for the whole app (weights 300-800 + italic 400).
             globals.css / atmosphor.css used to @import the same family again — three
             requests for one font, and a CSS @import is render-blocking. */
          href="https://fonts.googleapis.com/css2?family=Inter:ital,wght@0,300;0,400;0,450;0,500;0,600;0,700;0,800;1,400&display=swap"
          rel="stylesheet"
        />
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
        <script dangerouslySetInnerHTML={{ __html: accentInit }} />
      </head>
      <body>
        <IconSprite />
        <AtmosProvider>{children}</AtmosProvider>
      </body>
    </html>
  );
}
