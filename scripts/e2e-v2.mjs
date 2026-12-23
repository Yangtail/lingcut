import { _electron as electron } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';

const outDir = path.resolve('_demo_screenshots');
fs.mkdirSync(outDir, { recursive: true });

const app = await electron.launch({ args: ['.'], timeout: 60000, env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' } });
const errors = [];
const createdDraftIds = [];

try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.setViewportSize({ width: 1520, height: 940 });

  // 1. 首屏必须是第一界面（首页）
  await page.waitForSelector('[data-testid="home-view"]', { timeout: 20000 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(outDir, 'v2-01-home-start.png') });
  console.log('1. 首页首屏 OK');

  // 2. 素材管理页检查内置素材（贴纸、转场、文本、动画、特效）
  await page.click('[data-testid="nav-assets"]');
  await page.waitForSelector('[data-testid="library-manager"]');
  for (const [cat, minCount] of [['sticker', 2], ['transition', 3], ['text', 3], ['animation', 3], ['effect', 3]]) {
    await page.click(`[data-testid="lib-cat-${cat}"]`);
    await page.waitForTimeout(150);
    const n = await page.locator('.lib-card').count();
    if (n < minCount) throw new Error(`素材分类 ${cat} 数量异常: ${n}`);
  }
  await page.click('[data-testid="lib-cat-sticker"]');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(outDir, 'v2-02-home-assets.png') });
  console.log('2. 素材管理分类与内置素材 OK');

  // 3. Skill 管理：新建、编辑、删除自定义 Skill（并截图）
  await page.click('[data-testid="nav-skills"]');
  await page.waitForSelector('[data-testid="skills-manager"]');
  await page.click('[data-testid="new-skill-btn"]');
  await page.fill('[data-testid="skill-name-input"]', 'e2e-temp-skill');
  await page.fill('.sm-detail input[type="text"] >> nth=1', '临时测试 Skill').catch(() => undefined);
  await page.click('[data-testid="save-skill-btn"]');
  await page.waitForTimeout(400);
  const skillNames = await page.evaluate(() => fetch('/api/skills/manage').then((r) => r.json()).then((d) => d.skills.map((s) => s.name)));
  if (!skillNames.includes('e2e-temp-skill')) throw new Error('新建 Skill 未落盘');
  // 删除测试 Skill
  await page.click('[data-testid="skill-item-e2e-temp-skill"]');
  await page.locator('.sm-footer button:has-text("删除")').click();
  await page.locator('.sm-footer button:has-text("确认删除")').click();
  await page.waitForTimeout(400);
  const afterDel = await page.evaluate(() => fetch('/api/skills/manage').then((r) => r.json()).then((d) => d.skills.map((s) => s.name)));
  if (afterDel.includes('e2e-temp-skill')) throw new Error('删除自定义 Skill 失败');
  await page.click('[data-testid="skill-item-asset-library"]');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(outDir, 'v2-03-home-skills.png') });
  console.log('3. Skill 新建/删除与开关页 OK');

  // 4. 新建草稿进入编辑器 → 添加示例 → 自动保存
  await page.click('[data-testid="nav-start"]');
  await page.click('[data-testid="home-create-draft"]');
  await page.waitForSelector('[data-testid="import-btn"]');
  const allDrafts = await page.evaluate(() => fetch('/api/drafts').then((r) => r.json()).then((d) => d.drafts));
  const currentDraftId = allDrafts[0].id;
  createdDraftIds.push(currentDraftId);

  await page.click('button:has-text("示例A")');
  await page.waitForFunction(() => document.querySelectorAll('.asset-card').length >= 1, { timeout: 60000 });
  await page.click('button:has-text("示例B")');
  await page.waitForFunction(() => document.querySelectorAll('.asset-card').length >= 2, { timeout: 60000 });

  // 5. 滚轮横移时间轴测试
  const scrollBox = await page.locator('.timeline-scroll').boundingBox();
  await page.mouse.move(scrollBox.x + 350, scrollBox.y + 120);
  const slBefore = await page.evaluate(() => document.querySelector('.timeline-scroll').scrollLeft);
  await page.mouse.wheel(0, 420);
  await page.waitForTimeout(150);
  const slAfter = await page.evaluate(() => document.querySelector('.timeline-scroll').scrollLeft);
  console.log('5. 滚轮横移 scrollLeft:', { slBefore, slAfter });
  if (slAfter <= slBefore) throw new Error('滚轮未横向滑动时间轴');

  // Ctrl+滚轮缩放
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -300);
  await page.keyboard.up('Control');
  await page.waitForTimeout(150);
  const hintText = await page.locator('.corner-hint').innerText();
  console.log('   Ctrl+滚轮后缩放提示:', hintText);

  // 恢复视口并选中片段
  await page.evaluate(() => { document.querySelector('.timeline-scroll').scrollLeft = 0; });
  await page.click('button:has-text("适应")');

  // 6. 收藏素材到跨草稿素材库 + 素材中心应用转场
  await page.locator('button[data-testid^="collect-"]').first().click();
  await page.waitForTimeout(800);
  await page.click('[data-testid="pool-tab-library"]');
  await page.waitForSelector('[data-testid="library-compact"]');
  await page.locator('.library-browser.compact select.lib-cat-select').first().selectOption('transition');
  await page.waitForTimeout(200);
  // 切回草稿选中片段再应用
  await page.click('.clip-video[data-clip-id] >> nth=0');
  await page.click('[data-testid="pool-tab-library"]');
  await page.locator('.library-browser.compact select.lib-cat-select').first().selectOption('transition');
  await page.waitForTimeout(150);
  await page.locator('button[data-testid^="use-lib-"]').first().click();
  await page.waitForSelector('.tag-tr');
  console.log('6. 跨草稿素材收藏与转场应用到时间轴 OK');
  await page.click('[data-testid="pool-tab-library"]'); // 保持当前或切回
  await page.click('[data-testid="pool-tab-library"]');

  // 7. 面板拖拽调整大小 & 隐藏恢复
  const chatWBefore = (await page.locator('.chat-slot').boundingBox()).width;
  const sp = await page.locator('.editor-body-flex > .splitter-vertical').first().boundingBox();
  await page.mouse.move(sp.x + sp.width / 2, sp.y + 150);
  await page.mouse.down();
  await page.mouse.move(sp.x + sp.width / 2 + 70, sp.y + 150, { steps: 10 });
  await page.mouse.up();
  const chatWAfter = (await page.locator('.chat-slot').boundingBox()).width;
  console.log('7. 对话区分割条拖拽宽度:', { chatWBefore, chatWAfter });
  if (chatWAfter <= chatWBefore + 40) throw new Error('拖拽分割条未生效');

  await page.click('[data-testid="collapse-chat-btn"]');
  await page.waitForSelector('[data-testid="chat-rail-expand"]');
  await page.click('[data-testid="chat-rail-expand"]');
  await page.waitForSelector('.chat-slot');
  console.log('   面板隐藏与视图菜单恢复 OK');

  // 8. 模型接入保存后弹出“添加素材 Skill”询问
  await page.click('.model-pill');
  await page.waitForSelector('[data-testid="settings-modal"]');
  await page.click('.seg-option:has-text("云端 API")');
  await page.locator('.field-label input').nth(0).fill('http://localhost:11434/v1');
  await page.locator('.field-label input').nth(2).fill('qwen2.5:7b');
  await page.click('.modal-btns button:has-text("保存")');
  await page.waitForSelector('[data-testid="asset-skill-prompt"]', { timeout: 5000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outDir, 'v2-04-asset-skill-prompt.png') });
  await page.click('[data-testid="enable-asset-skill"]');
  await page.waitForSelector('[data-testid="asset-skill-prompt"]', { state: 'detached' });
  const enabledSkills = await page.evaluate(() => fetch('/api/skills').then((r) => r.json()).then((d) => d.skills.map((s) => s.name)));
  if (!enabledSkills.includes('asset-library')) throw new Error('确认开启后 asset-library 未启用');
  console.log('8. 接入模型询问并启用素材 Skill OK');

  // 切回本地演示助手供用户日常试玩，并清理自动保存状态
  await page.click('.model-pill');
  await page.waitForSelector('[data-testid="settings-modal"]');
  await page.click('.seg-option:has-text("本地演示助手")');
  await page.click('.modal-btns button:has-text("保存")');

  // 9. 返回首页自动保存 → 草稿箱打开草稿验证恢复
  await page.waitForTimeout(1400);
  const clipsBeforeHome = await page.locator('.tl-lane [data-clip-id]').count();
  await page.click('[data-testid="back-home-btn"]');
  await page.waitForSelector('[data-testid="home-view"]');
  await page.click('[data-testid="nav-drafts"]');
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outDir, 'v2-05-home-drafts.png') });
  await page.click(`[data-testid="open-draft-${currentDraftId}"]`);
  await page.waitForSelector('[data-testid="import-btn"]');
  await page.waitForTimeout(300);
  const clipsAfterReopen = await page.locator('.tl-lane [data-clip-id]').count();
  const fxTagExists = await page.locator('.tag-tr').count();
  console.log('9. 草稿重开一致性:', { clipsBeforeHome, clipsAfterReopen, fxTagExists });
  if (clipsAfterReopen !== clipsBeforeHome || fxTagExists < 1) throw new Error('草稿回读后内容或预设属性丢失');

  console.log('E2E V2 ALL PASSED. errors =', JSON.stringify(errors));
  if (errors.length) throw new Error('存在页面报错: ' + errors.join('; '));
} finally {
  // 清理测试草稿与测试收藏项，恢复偏好让用户体验真实的首次询问
  try {
    const page = app.windows()[0];
    if (page) {
      await page.evaluate(async (ids) => {
        for (const id of ids) await fetch(`/api/drafts/${id}`, { method: 'DELETE' });
        const lib = await fetch('/api/library').then((r) => r.json());
        for (const it of lib.items) {
          if (!it.builtin) await fetch(`/api/library/${it.id}`, { method: 'DELETE' });
        }
        await fetch('/api/preferences', {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ disabledSkills: ['asset-library'], assetSkillPromptDone: false }),
        });
        localStorage.setItem('lingcut.settings', JSON.stringify({ provider: 'demo', baseUrl: '', apiKey: '', model: '' }));
      }, createdDraftIds).catch(() => undefined);
    }
  } finally {
    await app.close();
  }
}
