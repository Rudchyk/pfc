import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';

export default function PwaDemoPage() {
  return (
    <Stack spacing={2}>
      <Typography variant="h4" component="h1">
        Демонстрація PWA
      </Typography>
      <Typography>
        Скористайтеся дією «Встановити застосунок» у нижній частині сторінки. Після встановлення PFC
        відкривається з іконки на початковому екрані як окремий застосунок.
      </Typography>
      <Typography>
        У production-режимі після першого успішного відкриття та активації service worker вимкніть
        мережу й перезавантажте сторінку. Замість даних задач відобразиться статична сторінка
        відсутності з’єднання. Відновіть мережу та натисніть «Спробувати знову».
      </Typography>
      <Typography>Демонстрація не зберігає задачі офлайн і не надсилає сповіщення.</Typography>
    </Stack>
  );
}
