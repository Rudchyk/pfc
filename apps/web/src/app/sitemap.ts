import { sitemapEntries } from '@/features/seo/policy';

export const dynamic = 'force-dynamic';

export default function sitemap() {
  return sitemapEntries(process.env);
}
