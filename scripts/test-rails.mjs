import { _electron as electron } from 'playwright-core';
import path from 'node:path';

const app = await electron.launch({ args: ['.'], timeout: 60000, env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' } });
try {
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1520, height: 940 });
  await page.evaluate(() => localStorage.removeItem('lingcut.layout.v2'));
  await page.reload();
  await page.waitForSelector('[data-testid="home-create-draft"]');
  await page.waitForSelector('[data-testid="home-create-draft"]');
  await page.click('[data-testid="home-create-draft"]');
  await page.waitForSelector('[data-testid="import-btn"]');

  // 确认没有任何“隐藏面板”的 X 按钮残留
  const xButtons = await page.locator('button[aria-label^="隐藏"]').count();
  console.log('隐藏类 X 按钮残留数 (期望 0):', xButtons);

  // 1. 对话区：点箭头 → 左窄栏出现 → 再点窄栏箭头 → 展开回来
  const wBefore = (await page.locator('.chat-slot').boundingBox()).width;
  await page.click('[data-testid="collapse-chat-btn"]');
  await page.waitForSelector('[data-testid="chat-rail-expand"]');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.resolve('_demo_screenshots/rails-01-chat-collapsed.png') });
  await page.click('[data-testid="chat-rail-expand"]');
  await page.waitForSelector('.chat-slot');
  const wAfter = (await page.locator('.chat-slot').boundingBox()).width;
  console.log('对话区折叠/呼出 OK, 展开前后宽度:', wBefore, wAfter);

  // 2. 素材库侧边栏：箭头收起为窄条 → 点窄条呼出
  await page.click('[data-testid="collapse-pool-btn"]');
  await page.waitForSelector('[data-testid="pool-rail-expand"]');
  await page.click('[data-testid="pool-rail-expand"]');
  await page.waitForSelector('[data-testid="media-pool"]');
  console.log('素材库侧边栏折叠/呼出 OK');

  // 3. 预览区：箭头收起为窄横条 → 再点窄横条呼出
  await page.click('[data-testid="collapse-preview-btn"]');
  await page.waitForSelector('[data-testid="preview-rail-expand"]');
  await page.screenshot({ path: path.resolve('_demo_screenshots/rails-02-preview-collapsed.png') });
  await page.click('[data-testid="preview-rail-expand"]');
  await page.waitForSelector('[data-area="预览区"]');
  console.log('预览区窄条折叠/呼出 OK');

  // 4. 时间轴：箭头收起为底部窄横条 → 再点窄横条呼出
  await page.click('[data-testid="collapse-timeline-btn"]');
  await page.waitForSelector('[data-testid="timeline-rail-expand"]');
  await page.click('[data-testid="timeline-rail-expand"]');
  await page.waitForSelector('[data-testid="timeline"]');
  console.log('时间轴窄条折叠/呼出 OK');

  // 5. 同时把预览和时间轴都收起，界面依然保留两个可点击箭头横条
  await page.click('[data-testid="collapse-preview-btn"]');
  await page.click('[data-testid="collapse-timeline-btn"]');
  await page.waitForSelector('[data-testid="preview-rail-expand"]');
  await page.waitForSelector('[data-testid="timeline-rail-expand"]');
  await page.screenshot({ path: path.resolve('_demo_screenshots/rails-03-all-collapsed.png') });
  await page.click('[data-testid="preview-rail-expand"]');
  await page.click('[data-testid="timeline-rail-expand"]');
  await page.waitForSelector('[data-testid="timeline"]');
  console.log('双区同时收起仍可一键呼出 OK');
} finally {
  await app.close();
}

// 清理测试产生的临时草稿
import { execSync } from 'node:child_process';
const files = (await import('node:fs')).readdirSync('data/drafts');
for (const f of files) {
  if (f.endsWith('.json')) (await import('node:fs')).unlinkSync('data/drafts/' + f);
}
console.log('cleaned test drafts');
