import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { connection } from 'next/server';

export default async function DemoEnvsPage() {
  await connection();

  return (
    <Stack spacing={3}>
      <Typography variant="h4" component="h1">
        Демонстрація підвантаження змінних середовища
      </Typography>
      <Box component="pre">
        {JSON.stringify(
          {
            TEST_ROOT_RUNTIME_VAR: process.env.TEST_ROOT_RUNTIME_VAR,
            TEST_WEB_RUNTIME_VAR: process.env.TEST_WEB_RUNTIME_VAR,
            NEXT_TEST_WEB_VAR: process.env.NEXT_TEST_WEB_VAR,
          },
          null,
          2,
        )}
      </Box>
    </Stack>
  );
}
