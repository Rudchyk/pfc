import { robotsRules } from '@/features/seo/policy';

export const dynamic = 'force-dynamic';

export default function robots() {
  return robotsRules(process.env);
}
