import { spawnSync } from 'node:child_process';
const r = spawnSync('npx', ['vitest', 'run', 'tests/soak.test.ts', '--reporter=verbose'], {
  stdio: 'inherit', shell: true, env: { ...process.env, SOAK: '1' },
});
process.exit(r.status ?? 1);
