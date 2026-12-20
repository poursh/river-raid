// Live-browser check: CRT post pipeline is attached on first load. Usage: node scripts/crt-check.mjs
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer-core';
const exe = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find((p) => existsSync(p));
if (!exe) throw new Error('No Chrome/Edge found');
const server = spawn('npx', ['vite', 'preview', '--port', '4199', '--strictPort'], { shell: true, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 3500));
const browser = await puppeteer.launch({ executablePath: exe, headless: 'new' });
let ok = false;
try {
  const page = await browser.newPage();
  await page.goto('http://localhost:4199/?seed=1982');
  await new Promise((r) => setTimeout(r, 1500));
  const r = await page.evaluate(() => ({ crt: window.__rr.scene.settings.crt, pipes: window.__rr.scene.cameras.main.postPipelines.length, gl: window.__rr.scene.game.renderer.type === 2 }));
  console.log(JSON.stringify(r));
  ok = !r.gl || (r.crt && r.pipes === 1);
} finally { await browser.close(); server.kill(); }
process.exit(ok ? 0 : 1);
