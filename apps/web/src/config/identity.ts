import type { Metadata } from 'next';

// Basic web identity is independent of the optional PWA manifest and worker.
export const webIdentity: Metadata = {
  title: 'PFC',
  description: 'Project Foundation Canon',
  icons: {
    icon: [
      { url: '/favicon.ico', type: 'image/x-icon', sizes: '16x16 32x32 48x48' },
      { url: '/mark.svg', type: 'image/svg+xml', sizes: 'any' },
    ],
    apple: { url: '/apple-touch-icon.png', type: 'image/png', sizes: '180x180' },
  },
};
