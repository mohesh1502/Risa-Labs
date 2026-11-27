import type { Metadata, Viewport } from 'next';
import './globals.css';
import { AppStateProvider } from '@/components/app-state';
import { Shell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'GrowthOS - CampusFest Chennai 2027',
  description:
    'Growth operating system for CampusFest Chennai 2027: funnel analytics, campaign and task management, ' +
    'experiment thresholds, constrained budget reallocation and a data-grounded AI growth analyst.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f8f9fb' },
    { media: '(prefers-color-scheme: dark)', color: '#0c0e13' },
  ],
};

/** Applies the stored theme before first paint so the page never flashes. */
const THEME_BOOT = `
(function(){try{
  var p=JSON.parse(localStorage.getItem('growthos.prefs.v1')||'{}');
  if(p.theme==='dark'||p.theme==='light'){document.documentElement.setAttribute('data-theme',p.theme);}
}catch(e){}})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body className="min-h-screen bg-bg text-fg antialiased">
        <AppStateProvider>
          <Shell>{children}</Shell>
        </AppStateProvider>
      </body>
    </html>
  );
}
