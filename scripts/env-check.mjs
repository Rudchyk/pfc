import { existsSync, readdirSync, statSync } from 'node:fs';

const errors = [];

const canonicalFiles = ['.env.example', '.env.local', '.env.qa.example', '.env.qa.local'];

const requiredFiles = ['.env.example', '.env.qa.example'];

const ignoredDirectories = new Set([
  '.git',
  '.next',
  '.turbo',
  '.cache',
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
]);

const locations = [
  '.',
  ...readdirSync('apps', { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(`apps/${entry.name}/package.json`))
    .map((entry) => `./apps/${entry.name}`),
];

const allowedFiles = new Set(
  locations.flatMap((location) => canonicalFiles.map((file) => `${location}/${file}`)),
);

for (const location of locations) {
  for (const file of requiredFiles) {
    const path = `${location}/${file}`;

    if (!existsSync(path) || !statSync(path).isFile()) {
      errors.push(`Missing required template: ${path}`);
    }
  }
}

function scan(directory) {
  for (const entry of readdirSync(directory, {
    withFileTypes: true,
  })) {
    const path = `${directory}/${entry.name}`;

    if (/^\.env(?:\.|$)/.test(entry.name)) {
      if (!allowedFiles.has(path) || !entry.isFile()) {
        errors.push(`Non-canonical environment file: ${path}`);
      }
    }

    if (
      entry.isDirectory() &&
      path !== './releases' &&
      path !== './runtime-env' &&
      !ignoredDirectories.has(entry.name)
    ) {
      scan(path);
    }
  }
}

scan('.');

if (errors.length > 0) {
  for (const error of errors) {
    console.error(`[FAIL] ${error}`);
  }

  process.exitCode = 1;
} else {
  console.log('[PASS] Canonical environment file structure.');
}
