import { _electron as electron } from 'playwright-core';
import path from 'node:path';

const app = await electron.launch({ args: ['.'], timeout: 60000, env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' } });
try {
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1520, height: 940 });
  await page.waitForSelector('[data-testid="home-create-draft"]'); await page.click('[data-testid="home-create-draft"]'); await page.waitForSelector('[data-testid="import-btn"]');
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.resolve('_demo_screenshots/apple-00-empty.png') });

  await page.click('button:has-text("示例A")');
  await page.waitForFunction(() => document.querySelectorAll('.asset-card').length >= 1, { timeout: 60000 });
  await page.click('button:has-text("示例B")');
  await page.waitForFunction(() => document.querySelectorAll('.asset-card').length >= 2, { timeout: 60000 });
  await page.click('button:has-text("适应")');
  await page.waitForTimeout(300);

  const firstClip = page.locator('.clip-video[data-clip-id]').first();
  await firstClip.click();
  await page.click('.quick-chip:has-text("加字幕")');
  await page.waitForSelector('[data-testid="draft-card"]');
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.resolve('_demo_screenshots/apple-01-draft.png') });

  await page.click('[data-testid="apply-draft"]');
  await page.waitForTimeout(500);

  // hover a track header to check hover-reveal buttons look clean (then move away for clean shot)
  await page.click('[data-testid="settings-modal"]', { timeout: 100 }).catch(() => {});
} finally {
  await app.close();
}

const app2 = await electron.launch({ args: ['.'], timeout: 60000, env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' } });
try {
  const page = await app2.firstWindow();
  await page.setViewportSize({ width: 1520, height: 940 });
  await page.waitForSelector('[data-testid="import-btn"]');
  await page.click('button:has-text("示例A")');
  await page.waitForFunction(() => document.querySelectorAll('.asset-card').length >= 1, { timeout: 60000 });
  await page.click('button:has-text("示例B")');
  await page.waitForFunction(() => document.querySelectorAll('.asset-card').length >= 2, { timeout: 60000 });
  await page.click('.tl-track-header .th-name >> nth=2');
  await page.click('.quick-chip:has-text("加字幕")');
  await page.waitForSelector('[data-testid="draft-card"]');
  await page.click('[data-testid="apply-draft"]');
  await page.click('button:has-text("适应")');
  // hover track header to reveal buttons for shot
  await page.locator('.tl-track-header').nth(2).hover();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.resolve('_demo_screenshots/apple-02-rich.png') });

  await page.click('.model-pill');
  await page.waitForSelector('[data-testid="settings-modal"]');
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.resolve('_demo_screenshots/apple-03-modal.png') });
} finally {
  await app2.close();
}
