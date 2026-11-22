/* Starts only this repository's built process; no external database is contacted. */
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const assert = require('node:assert/strict');

const port = 18992;
const child = spawn(process.execPath, ['dist/src/main.js'], {
  env: {
    ...process.env, NODE_ENV: 'production', PORT: String(port), WORKER_ENABLED: 'false',
    DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/isolated',
    JWT_SECRET: randomBytes(48).toString('base64'),
    ML_PREDICT_URL: 'http://127.0.0.1:1/predict',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
child.stderr.on('data', (b) => { output += b; });
const exited = new Promise((resolve) => child.once('exit', resolve));
async function main() {
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Startup timeout: ${output}`)), 15000);
    child.once('exit', (code) => { clearTimeout(timeout); reject(new Error(`Exit ${code}: ${output}`)); });
    child.stdout.on('data', (b) => {
      output += b;
      if (output.includes('Nest application successfully started')) { clearTimeout(timeout); resolve(); }
    });
  });
  const base = `http://127.0.0.1:${port}`;
  let health;
  for (let attempt = 0; attempt < 20; attempt++) {
    try { health = await fetch(`${base}/health`); break; }
    catch { await new Promise((r) => setTimeout(r, 50)); }
  }
  assert.equal(health?.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });
  assert.equal((await fetch(`${base}/auth/me`)).status, 401);
  const doc = await (await fetch(`${base}/docs-json`)).json();
  assert.ok(doc.paths['/transacciones'].post.requestBody);
  assert.ok(doc.paths['/admin/metricas']);
  const invalid = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(invalid.status, 400);
  let rate;
  for (let i = 0; i < 12; i++) {
    rate = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (rate.status === 429) break;
  }
  assert.equal(rate.status, 429);
  console.log('Production smoke OK: startup without Python/DB, health, 401, 400, 429 and OpenAPI.');
}
main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  child.kill('SIGTERM'); // Exact child PID only; Windows terminates this process.
  await exited;
});
