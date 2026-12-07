import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import Link from 'next/link';
import { connection } from 'next/server';

import { JsonLd } from '@/features/seo/JsonLd';
import { aboutPage, publicMetadata, structuredData, topics } from '@/features/seo/policy';

export async function generateMetadata() {
  await connection();
  return publicMetadata(aboutPage, process.env);
}

export default async function AboutPage() {
  await connection();
  return (
    <Stack component="article" spacing={3}>
      <JsonLd value={structuredData(aboutPage, process.env)} />
      <Typography component="h1" variant="h4">
        {aboutPage.title}
      </Typography>
      <Typography>{aboutPage.description}</Typography>
      <Typography component="h2" variant="h5">
        Фундамент проєкту
      </Typography>
      <Typography>
        PFC — референсний застосунок на Next.js та Material UI, який демонструє спільні інженерні
        правила й опційні плани впровадження.
      </Typography>
      <Typography>
        <Link href={topics.foundation.path} prefetch={false}>
          {topics.foundation.title}
        </Link>
      </Typography>
    </Stack>
  );
}
