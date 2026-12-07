import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Демонстрації',
  description: 'Базові системні компоненти та приклади їх використання в PFC.',
};

export default function DemoLayout({ children }: { children: ReactNode }) {
  return children;
}
