export default {
  singleQuote: true,
  trailingComma: 'all',
  tabWidth: 2,
  useTabs: false,
  printWidth: 100,
  endOfLine: 'lf',
  plugins: ['prettier-plugin-astro'],
  overrides: [
    { files: '**/*.astro', options: { parser: 'astro' } },
    {
      files: '**/*.md',
      options: {
        proseWrap: 'preserve',
      },
    },
  ],
};
