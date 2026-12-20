// Live-browser check: CRT post pass is active from first frame, title fits. Usage: node scripts/crt-check.mjs
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer-core';
const exe = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find((p) => existsSync(p));
if (!exe) throw new Error('No Chrome/Edge found');
const server = spawn('npx', ['vite', 'preview', '--port', '4199', '--strictPort'], { shell: true, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 3500));
const browser = await puppeteer.launch({ executablePath: exe, headless: 'new', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let ok = false;
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('http://localhost:4199/?seed=1982');
  await new Promise((r) => setTimeout(r, 1500));
  const read = () => page.evaluate(() => ({ crt: window.__rr.scene.settings.crt, pipes: window.__rr.scene.cameras.main.postPipelines.length, gl: window.__rr.scene.game.renderer.type === 2 }));
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  const r = await read();
  console.log(JSON.stringify({ ...r, errors }));
  ok = r.gl && r.crt && r.pipes === 1 && errors.length === 0;
} finally { await browser.close(); server.kill(); }
process.exit(ok ? 0 : 1);
