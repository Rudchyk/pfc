import Box from '@mui/material/Box';
import Container from '@mui/material/Container';
import Typography from '@mui/material/Typography';

import { InstallApp } from '@/features/pwa/InstallApp';
import { ConsentSettings } from '@/features/analytics/ConsentSettings';

export function SiteFooter() {
  return (
    <Box component="footer" sx={{ borderTop: 1, borderColor: 'divider', py: 2 }}>
      <Container maxWidth="lg">
        <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center' }}>
          © {new Date().getUTCFullYear()} PFC. Усі права захищено.
        </Typography>
        <ConsentSettings />
        <InstallApp />
      </Container>
    </Box>
  );
}
