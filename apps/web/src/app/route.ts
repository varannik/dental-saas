import type { NextRequest } from 'next/server';
import { language, languageCookie } from '../site/locale';

/** The public site starts in Persian, or in the language that the visitor chose before. */
export function GET(request: NextRequest) {
  return new Response(null, {
    status: 307,
    headers: {
      // Relative, because behind the proxy the server does not know its public address.
      location: `/${language(request.cookies.get(languageCookie)?.value)}`,
      'cache-control': 'private, no-store',
    },
  });
}
