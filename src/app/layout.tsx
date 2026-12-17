import type { Metadata, Viewport } from 'next';
import './globals.css';
import { EntryRedirect } from '@/components/entry-redirect';

export const metadata: Metadata = {
  title: 'PaperCast — 論文を日本語ポッドキャストに',
  description:
    '論文のPDFを読み込むだけで、AIがやさしく解説する日本語のポッドキャストを自動生成します。PDFはブラウザ内で解析され、サーバーに送信されません。',
  applicationName: 'PaperCast',
};

export const viewport: Viewport = {
  themeColor: '#f7f5f0',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body className="antialiased">
        <EntryRedirect />
        {children}
      </body>
    </html>
  );
}
