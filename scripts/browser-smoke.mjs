// Headless browser smoke + perf run against the built bundle (dist/index.html
// served by `vite preview`). Usage: node scripts/browser-smoke.mjs [seconds]
// Needs Chrome or Edge; set CHROME_PATH to override autodetection.
import { existsSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer-core';

const seconds = Number(process.argv[2] ?? 20);
const candidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const exe = candidates.find((p) => existsSync(p));
if (!exe) throw new Error('No Chrome/Edge found; set CHROME_PATH');

const server = spawn('npx', ['vite', 'preview', '--port', '4199', '--strictPort'], { shell: true, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 3500));

mkdirSync('shots', { recursive: true });
const browser = await puppeteer.launch({
  executablePath: exe,
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
  defaultViewport: { width: 1280, height: 720 },
});
const errors = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('http://localhost:4199/?seed=1982&bot=1&god=1&fps=1', { waitUntil: 'load' });
  await new Promise((r) => setTimeout(r, 1500));
  await page.screenshot({ path: 'shots/title.png' });
  await page.keyboard.press('Enter');
  const samples = [];
  const m0 = await page.metrics();
  const t0 = Date.now();
  let shot = 0;
  while ((Date.now() - t0) / 1000 < seconds) {
    await new Promise((r) => setTimeout(r, 1000));
    const s = await page.evaluate(() => {
      const rr = window.__rr;
      return {
        fps: rr.scene.game.loop.actualFps,
        mode: rr.sim.mode,
        score: rr.sim.score,
        dist: Math.round(rr.sim.distance),
        fuel: Math.round(rr.sim.fuel),
        ui: rr.scene.ui,
      };
    });
    samples.push(s);
    if (shot++ % 4 === 1) await page.screenshot({ path: `shots/play${shot}.png` });
    if (s.ui === 'over') break;
  }
  const m1 = await page.metrics();
  console.log('main-thread busy %', (((m1.TaskDuration - m0.TaskDuration) / ((Date.now() - t0) / 1000)) * 100).toFixed(1), 'heap MB', (m1.JSHeapUsedSize / 1e6).toFixed(1));
  await page.screenshot({ path: 'shots/end.png' });
  const fps = samples.map((s) => s.fps);
  console.log('samples', JSON.stringify(samples.slice(-3)));
  console.log(`fps min=${Math.min(...fps).toFixed(1)} avg=${(fps.reduce((a, b) => a + b, 0) / fps.length).toFixed(1)} n=${fps.length}`);
  console.log('errors', errors.length ? errors : 'none');
} finally {
  await browser.close();
  server.kill();
}
