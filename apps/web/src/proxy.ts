import { NextResponse, type NextRequest } from 'next/server';

import { publicPages } from '@/features/seo/policy';

// Reject absent public content before the root loading boundary can stream a soft 404.
export function proxy(request: NextRequest) {
  if (publicPages.some((page) => page.path === request.nextUrl.pathname))
    return NextResponse.next();
  const destination = request.nextUrl.clone();
  destination.pathname = '/404';
  destination.search = '';
  return NextResponse.rewrite(destination, { status: 404, headers: { 'X-Robots-Tag': 'noindex' } });
}

export const config = { matcher: ['/about/:path*'] };
