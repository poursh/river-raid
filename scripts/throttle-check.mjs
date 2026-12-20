// Live-browser check: Up/Down change throttle, HUD shows it. Usage: node scripts/throttle-check.mjs
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer-core';
const exe = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find((p) => existsSync(p));
if (!exe) throw new Error('No Chrome/Edge found');
const server = spawn('npx', ['vite', 'preview', '--port', '4198', '--strictPort'], { shell: true, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 3500));
const browser = await puppeteer.launch({ executablePath: exe, headless: 'new' });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('http://localhost:4198/?seed=1982&god=1');
  await new Promise((r) => setTimeout(r, 1500));
  await page.keyboard.press('Enter');
  await new Promise((r) => setTimeout(r, 500));
  const thr = () => page.evaluate(() => window.__rr.sim.throttle);
  const t0 = await thr();
  await page.keyboard.down('ArrowUp'); await new Promise((r) => setTimeout(r, 1500)); await page.keyboard.up('ArrowUp');
  const t1 = await thr();
  await new Promise((r) => setTimeout(r, 500));
  const t1b = await thr();
  await page.keyboard.down('ArrowDown'); await new Promise((r) => setTimeout(r, 4000)); await page.keyboard.up('ArrowDown');
  const t2 = await thr();
  console.log(JSON.stringify({ t0, t1, held: t1 === t1b, t2, errors }));
} finally { await browser.close(); server.kill(); }
