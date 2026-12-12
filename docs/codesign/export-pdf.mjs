// Export a co-design paper mock-up to PDF (A4, one version per page),
// plus a PNG of each page in /tmp for a quick look.
// Run from the repo root: node docs/codesign/export-pdf.mjs [name]
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '../../frontend/package.json'));
const { chromium } = require('playwright');

const name = process.argv[2] ?? 'contribution_record_mockups_cn';
// Use whichever headless shell is already installed, if the bundled one is missing.
function installedShell() {
  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (!existsSync(cache)) return undefined;
  for (const dir of readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse()) {
    const bin = path.join(cache, dir, 'chrome-headless-shell-mac-arm64/chrome-headless-shell');
    if (existsSync(bin)) return bin;
  }
  return undefined;
}
let browser;
try {
  browser = await chromium.launch();
} catch {
  browser = await chromium.launch({ executablePath: installedShell() });
}
const page = await browser.newPage();
await page.goto(pathToFileURL(path.join(here, `${name}.html`)).href);
await page.emulateMedia({ media: 'print' });
await page.pdf({ path: path.join(here, `${name}.pdf`), format: 'A4', printBackground: true, preferCSSPageSize: true });
await page.setViewportSize({ width: 794, height: 1123 });
await page.emulateMedia({ media: 'screen' });
const pages = await page.$$('.page');
for (const [i, el] of pages.entries()) await el.screenshot({ path: path.join('/tmp', `${name}-${i + 1}.png`) });
await browser.close();
console.log(`ok: ${pages.length} pages`);
