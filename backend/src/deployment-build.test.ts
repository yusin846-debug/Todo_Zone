import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('resolves Node types and emits JS when Vercel compiles through a temporary tsconfig', () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const directory = mkdtempSync(join(tmpdir(), 'todo-zone-vercel-build-'));
  try {
    const configuration = join(directory, 'tsconfig.json');
    writeFileSync(
      configuration,
      JSON.stringify({
        extends: join(root, 'tsconfig.json'),
        compilerOptions: {
          noCheck: true,
          noEmit: false,
          rootDir: root,
          outDir: join(directory, 'output'),
          rewriteRelativeImportExtensions: true,
        },
        files: [join(root, 'api/index.ts')],
        include: [],
        exclude: [],
      }),
    );
    const result = spawnSync(
      process.execPath,
      [join(root, 'node_modules/typescript/bin/tsc'), '--project', configuration],
      { cwd: root, encoding: 'utf8', timeout: 15_000 },
    );
    expect(result.status, result.stdout + result.stderr).toBe(0);
    const emitted = readFileSync(join(directory, 'output/api/index.js'), 'utf8');
    expect(emitted).toContain('../backend/src/app.js');
    expect(emitted).toContain('res.setHeader(');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
