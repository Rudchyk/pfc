import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';

import { JsonLd } from '@/features/seo/JsonLd';
import {
  aboutPage,
  findTopic,
  publicMetadata,
  structuredData,
  topics,
} from '@/features/seo/policy';

type Props = { params: Promise<{ topic: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return Object.keys(topics).map((topic) => ({ topic }));
}

export async function generateMetadata({ params }: Props) {
  const page = findTopic((await params).topic);
  if (!page) notFound();
  await connection();
  return publicMetadata(page, process.env);
}

export default async function TopicPage({ params }: Props) {
  const page = findTopic((await params).topic);
  if (!page) notFound();
  await connection();
  return (
    <Stack component="article" spacing={3}>
      <JsonLd value={structuredData(page, process.env)} />
      <Typography component="h1" variant="h4">
        {page.title}
      </Typography>
      <Typography>{page.description}</Typography>
      <Typography component="h2" variant="h5">
        Перевірки
      </Typography>
      <Typography>
        Unit, component, Playwright і Lighthouse перевіряють поведінку референсної реалізації.
      </Typography>
      <Typography>
        <Link href={aboutPage.path} prefetch={false}>
          Про PFC
        </Link>
      </Typography>
    </Stack>
  );
}
