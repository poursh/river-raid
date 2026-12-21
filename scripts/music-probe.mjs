// Headless probe: music starts after a gesture, N mutes music only, pause/over silence it.
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer-core';
const exe = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find((p) => existsSync(p));
const server = spawn('npx', ['vite', 'preview', '--port', '4198', '--strictPort'], { shell: true, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 3500));
const browser = await puppeteer.launch({ executablePath: exe, headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'], defaultViewport: { width: 1280, height: 720 } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.evaluateOnNewDocument((mm) => { localStorage.clear(); if (mm) localStorage.setItem('riverraid.neon.v1', JSON.stringify({ musicMute: true })); }, process.env.MM === '1');
  await page.goto('http://localhost:4198/?seed=1982&god=1&fps=1', { waitUntil: 'load' });
  await wait(1500);
  const st = () => page.evaluate(() => { const m = window.__rr.scene.music; return { ctx: !!window.__rr.scene.sfx.context, mode: m.mode, gain: m.out ? +m.out.gain.value.toFixed(3) : null, step: m.step, ui: window.__rr.scene.ui }; });
  console.log('before gesture', await st());
  await page.keyboard.press('Enter'); await wait(1200);
  console.log('after Enter (play)', await st());
  await page.keyboard.down('KeyN'); await wait(90); await page.keyboard.up('KeyN'); await wait(500);
  console.log('after N (music mute)', await st(), await page.evaluate(() => window.__rr.scene.settings));
  await page.keyboard.down('KeyN'); await wait(90); await page.keyboard.up('KeyN'); await wait(500);
  await page.keyboard.down('KeyP'); await wait(90); await page.keyboard.up('KeyP'); await wait(600);
  console.log('paused', await st());
  await page.keyboard.down('KeyP'); await wait(90); await page.keyboard.up('KeyP'); await wait(600);
  console.log('resumed', await st());
  const fps = await page.evaluate(() => new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 > 5000) res(n / 5); else requestAnimationFrame(f); }; f(); }));
  console.log('fps ~', fps.toFixed(0), 'errors', errs);
} finally { await browser.close(); server.kill(); }
