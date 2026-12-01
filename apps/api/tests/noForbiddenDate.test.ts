import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

const SOURCE_DIRS = [
  path.join(REPO_ROOT, 'apps', 'api', 'src'),
  path.join(REPO_ROOT, 'apps', 'web', 'src'),
];

const ALLOWED_FILES = new Set([
  path.normalize(path.join(REPO_ROOT, 'apps', 'api', 'src', 'services', 'clock.ts')),
]);

function collectSourceFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) {
    return [];
  }
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(fullPath));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.(ts|tsx)$/.test(entry.name)) {
      files.push(path.normalize(fullPath));
    }
  }
  return files;
}

describe('Date.now() and new Date() prohibition', () => {
  it('never calls Date.now() or new Date() outside clock.ts and test files', () => {
    const violations: string[] = [];

    for (const dir of SOURCE_DIRS) {
      for (const file of collectSourceFiles(dir)) {
        if (ALLOWED_FILES.has(file)) {
          continue;
        }
        const content = fs.readFileSync(file, 'utf8');
        if (/\bDate\.now\s*\(/.test(content) || /\bnew\s+Date\s*\(/.test(content)) {
          violations.push(path.relative(REPO_ROOT, file));
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
