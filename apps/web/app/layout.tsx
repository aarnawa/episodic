import '@fontsource-variable/archivo/wdth.css';
import archivo from '@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2';
import './globals.css';
import type { Metadata, Viewport } from 'next';
import { preload } from 'react-dom';
import { BottomNav, Footer, Header } from '@/components/header';
import { WebVitals } from '@/components/web-vitals';
import { getSession } from '@/lib/api';

export const metadata: Metadata = {
  title: { default: 'Episodic: talk about tonight’s episode', template: '%s · Episodic' },
  description: 'Rate the episode you just watched, read what the room thought, and join in. Nothing past where you are shows until you turn it over.',
};
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#1f4fa0' },
    { media: '(prefers-color-scheme: dark)', color: '#14305f' },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Ask for the font with the page instead of after the stylesheet has been read.
  preload(archivo, { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' });
  const me = await getSession();
  return (
    <html lang="en">
      <body>
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-card focus:p-3">
          Skip to the page
        </a>
        <Header me={me} />
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[90rem] flex-1 px-4 pt-7 focus:outline-none sm:px-6 lg:px-10">
          {children}
        </main>
        <Footer />
        <BottomNav />
        <WebVitals />
      </body>
    </html>
  );
}
