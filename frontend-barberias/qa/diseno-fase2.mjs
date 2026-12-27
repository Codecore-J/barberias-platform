import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://localhost:63261';
const CAPTURES = 'C:/Users/Magnaurys J/barberias-platform/frontend-barberias/qa-capturas/diseno-fase2';
fs.mkdirSync(CAPTURES, { recursive: true });

const ACCOUNTS = {
  cliente: { email: 'fernandolora386@gmail.com', password: 'Vaquu123-' },
  dual: { email: 'daniel123@gmail.com', password: 'Vaquu123-' },
  admin: { email: 'alexjime386@gmail.com', password: 'Vaquu123-' },
};

async function login(page, email, password) {
  await page.goto(`${BASE}/auth/login`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  await page.fill('input[type="email"], input[placeholder*="correo" i]', email);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForTimeout(6000);
  return page.url();
}

async function selectSede(page) {
  const btn = page.locator('button:has-text("Seleccionar")').first();
  if (await btn.isVisible().catch(() => false)) {
    await btn.click();
    await page.waitForTimeout(3000);
  }
}

async function runAccount(browser, accountKey, viewport, suffix) {
  const account = ACCOUNTS[accountKey];
  const label = `${accountKey}-${suffix}`;
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const consoleErrors = [];
  const failedRequests = [];
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('requestfailed', (req) => { failedRequests.push(`${req.method()} ${req.url()}`); });

  const url = await login(page, account.email, account.password);
  console.log(`[${label}] After login URL:`, url);
  await page.screenshot({ path: path.join(CAPTURES, `pw-${label}-login.png`) });

  const isAdmin = accountKey === 'admin' || accountKey === 'dual';
  if (isAdmin) {
    await selectSede(page);
    console.log(`[${label}] After sede selection URL:`, page.url());
    await page.screenshot({ path: path.join(CAPTURES, `pw-${label}-sede.png`) });
  }

  const screens = isAdmin
    ? ['/admin/agenda', '/admin/horarios', '/admin/antecedentes', '/admin/tickets', '/admin/servicios', '/admin/categorias', '/admin/usuarios', '/barbero/horarios', '/barbero/servicios', '/barbero/antecedentes', '/admin/propuestas-horario', '/admin/solicitudes-antecedentes']
    : ['/', '/barberias', '/reservas/mis-reservas', '/catalogo', '/reservas/nueva'];

  for (const s of screens) {
    await page.goto(`${BASE}${s}`, { waitUntil: 'networkidle' }).catch(() => {});
    await page.waitForTimeout(2000);
    const name = s.replace(/\//g, '-').replace(/^-/, '') || 'home';
    await page.screenshot({ path: path.join(CAPTURES, `pw-${label}-${name}.png`) });
    console.log(`[${label}] Visited:`, s, page.url());
  }

  const realFailed = failedRequests.filter((r) => !r.includes('chunk-') && !r.includes('ERR_ABORTED'));
  const realErrors = consoleErrors.filter((e) => !e.includes('401') && !e.includes('Unauthorized'));

  console.log(`[${label}] Console errors:`, realErrors.length);
  realErrors.forEach((e) => console.log('  ERR:', e));
  console.log(`[${label}] Failed requests:`, realFailed.length);
  realFailed.forEach((r) => console.log('  FAIL:', r));

  await context.close();
  return { label, consoleErrors: realErrors.length, failedRequests: realFailed.length };
}

async function run() {
  const browser = await chromium.launch({ headless: true });
  const results = [];

  results.push(await runAccount(browser, 'admin', { width: 1280, height: 800 }, '1280'));
  results.push(await runAccount(browser, 'cliente', { width: 360, height: 800 }, '360'));
  results.push(await runAccount(browser, 'dual', { width: 1280, height: 800 }, '1280'));
  results.push(await runAccount(browser, 'cliente', { width: 1280, height: 800 }, '1280'));

  console.log('\n=== SUMMARY ===');
  results.forEach((r) => console.log(`${r.label}: console=${r.consoleErrors}, failed=${r.failedRequests}`));

  await browser.close();
}

run().catch((e) => { console.error(e); process.exit(1); });