import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'n8n Agent Studio · Dashboard',
  description: 'Unified observability across all three production-grade n8n workflows.'
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
