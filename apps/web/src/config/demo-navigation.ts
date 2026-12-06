export const globalErrorDemoPath = '/demo/global-error';

type DemoNavigationItem = {
  href: string;
  label: string;
  description: string;
  document?: boolean;
};

export const demoNavigation: readonly DemoNavigationItem[] = [
  {
    href: '/demo/envs',
    label: 'Змінні середовища',
    description: 'Демонстрація підвантаження змінних середовища.',
  },
  {
    href: '/demo/404',
    label: '404',
    description: 'Справжня сторінка для неіснуючого маршруту.',
  },
  {
    href: '/demo/error',
    label: 'Error',
    description: 'Обробка помилки маршруту та повторна спроба.',
  },
  {
    href: globalErrorDemoPath,
    label: 'Global Error',
    description: 'Незалежна обробка помилки кореневого layout.',
  },
  {
    href: '/demo/loading',
    label: 'Loader та Skeleton',
    description: 'Завантаження маршруту із демонстраційною затримкою.',
  },
  {
    href: '/demo/global-loading',
    label: 'Global Loader',
    description: 'Паралельні операції та завершення з помилкою.',
  },
  {
    href: '/demo/notifications',
    label: 'Сповіщення',
    description: 'Чотири типи сповіщень і черга повідомлень.',
  },
  {
    href: '/demo/layout',
    label: 'Layout',
    description: 'Розташування footer на короткій та довгій сторінці.',
  },
  {
    href: '/demo/theme',
    label: 'Тема',
    description: 'Світла, темна та системна тема, кольори й типографіка.',
  },
  {
    href: '/demo/pwa',
    label: 'PWA',
    description: 'Встановлення застосунку та відновлення після втрати мережі.',
  },
  {
    href: '/robots.txt',
    label: 'robots.txt',
    description: 'Правила сканування сайту пошуковими роботами.',
    document: true,
  },
  {
    href: '/sitemap.xml',
    label: 'sitemap.xml',
    description: 'XML-карта дозволених до індексації сторінок.',
    document: true,
  },
];
