import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const FRAMES_DIR = path.join(PROJECT_ROOT, 'frames');
const REVIEW_DIR = path.join(PROJECT_ROOT, 'review');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.json': 'application/json',
};

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      const filePath = path.join(rootDir, cleanUrl === '/' ? 'src/index.html' : cleanUrl);
      if (!filePath.startsWith(rootDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function findChromeExecutable() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('No Chrome or Edge executable found.');
}

async function main() {
  const args = process.argv.slice(2);
  const isTest = args.includes('--test');
  const outDir = isTest ? REVIEW_DIR : FRAMES_DIR;
  fs.mkdirSync(outDir, { recursive: true });

  // Keyframes for visual & motion inspection:
  // 12 (0.5s), 44 (1.83s), 58 (2.42s peak downstroke flex), 72 (3.0s release + lift), 92 (3.83s recovery fold), 132 (5.5s glide + V flock)
  const framesToRender = isTest
    ? [12, 44, 58, 72, 92, 132]
    : Array.from({ length: 144 }, (_, i) => i);

  const { server, port } = await startStaticServer(PROJECT_ROOT);
  const chromePath = findChromeExecutable();
  console.log(`Server listening on http://127.0.0.1:${port}, Chrome: ${chromePath}`);

  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: 'new',
    args: [
      '--window-size=1920,816',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--no-sandbox',
      '--disable-setuid-sandbox',
    ],
    defaultViewport: { width: 1920, height: 816, deviceScaleFactor: 1 },
  });

  try {
    const page = await browser.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.error('[PAGE ERROR]', msg.text());
    });
    page.on('pageerror', (err) => console.error('[PAGE EXCEPTION]', err));

    await page.goto(`http://127.0.0.1:${port}/src/index.html`, { waitUntil: 'networkidle0', timeout: 60000 });

    await page.waitForFunction(() => window.__READY === true || Boolean(window.__ERROR), { timeout: 60000 });
    const err = await page.evaluate(() => window.__ERROR || null);
    if (err) throw new Error(`Scene initialization failed:\n${err}`);

    const tStart = Date.now();
    for (let idx = 0; idx < framesToRender.length; idx++) {
      const f = framesToRender[idx];
      await page.evaluate((frameIdx) => {
        window.__renderFrame(frameIdx);
      }, f);

      const fname = isTest
        ? `test_frame_${String(f).padStart(4, '0')}.png`
        : `frame_${String(f).padStart(4, '0')}.png`;
      const outPath = path.join(outDir, fname);

      // Extract PNG directly from the WebGL canvas (fast, lossless, exact 1920x816!)
      const dataUrl = await page.evaluate(() => {
        const c = document.querySelector('canvas');
        return c.toDataURL('image/png');
      });
      const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
      fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));

      if (isTest || f % 12 === 0 || f === 143) {
        const elapsed = ((Date.now() - tStart) / 1000).toFixed(1);
        console.log(`Rendered ${fname} (${idx + 1}/${framesToRender.length}) [${elapsed}s]`);
      }
    }
    console.log(`Done! Rendered ${framesToRender.length} frame(s) to ${outDir}`);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
