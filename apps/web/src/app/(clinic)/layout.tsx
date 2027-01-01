import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { SessionProvider } from '../../lib/session';
import { VoiceProvider } from '../../lib/voice/voice-provider';
import messages from '../../messages/en.json';
import '@fontsource-variable/figtree/wght.css';
import '../globals.css';

export const metadata: Metadata = {
  title: messages.app.name,
  description: messages.app.tagline,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <SessionProvider>
          <VoiceProvider>{children}</VoiceProvider>
        </SessionProvider>
      </body>
    </html>
  );
}
