// Screenshot each biome in the built bundle (autopilot + god mode, shot ~1.5 s after a section change).
// Usage: node scripts/biome-shots.mjs [maxSeconds]   (needs dist/ built and Chrome/Edge)
import { existsSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer-core';

const maxSeconds = Number(process.argv[2] ?? 90);
const exe = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].filter(Boolean).find((p) => existsSync(p));
if (!exe) throw new Error('No Chrome/Edge found; set CHROME_PATH');
const server = spawn('npx', ['vite', 'preview', '--port', '4198', '--strictPort'], { shell: true, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 3500));
mkdirSync('shots', { recursive: true });
const browser = await puppeteer.launch({ executablePath: exe, headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], defaultViewport: { width: 1280, height: 720 } });
const errors = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('http://localhost:4198/?seed=1982&bot=1&god=1', { waitUntil: 'load' });
  await new Promise((r) => setTimeout(r, 1200));
  await page.keyboard.press('Enter');
  const done = new Set();
  const t0 = Date.now();
  let lastSection = 0;
  while ((Date.now() - t0) / 1000 < maxSeconds && done.size < 4) {
    await new Promise((r) => setTimeout(r, 250));
    const st = await page.evaluate(() => ({ s: window.__rr.sim.section, b: window.__rr.sim.gen.chunks.get(Math.floor((window.__rr.sim.camY + 108) / 48))?.biome }));
    if (st.s !== lastSection) {
      lastSection = st.s;
      await new Promise((r) => setTimeout(r, 400));
      await page.screenshot({ path: `shots/section${st.s}-transition.png` });
    }
    if (st.b !== undefined && !done.has(st.b) && st.s - 1 >= st.b * 2 + 1) {
      done.add(st.b);
      await page.screenshot({ path: `shots/biome${st.b}.png` });
    }
  }
  console.log('biomes captured:', [...done].join(','), 'section', lastSection, 'errors', errors.length, errors.slice(0, 3));
} finally {
  await browser.close();
  server.kill();
}
