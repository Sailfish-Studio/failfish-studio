/**
 * 编辑器冒烟 E2E（Playwright，Chromium）。
 * 流程：启动 → 项目管理器渲染 → 新建 2D 工程 → 进入编辑器 →
 * 调色板出现（含核心与模板预置类库）→（工作区面板存在）→ TopBar 可见。
 * 不依赖不稳定时序：全部断言用 Playwright 自动等待，不用固定 sleep。
 */
import { expect, test } from '@playwright/test';

test.describe('编辑器冒烟', () => {
  test('项目管理器 → 新建 2D 工程 → 编辑器壳渲染', async ({ page }) => {
    // 1) 启动：项目管理器首屏
    await page.goto('/');
    await expect(page).toHaveTitle(/failfish Studio/);
    await expect(page.locator('.ff-pm')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'failfish Studio' })).toBeVisible();

    // 2) 新建 2D 工程：打开对话框 → 选 2D 模板 → 填工程名 → 创建并打开
    await page.getByRole('button', { name: '新建', exact: true }).click();
    const dialog = page.locator('.ff-dialog').filter({ hasText: '新建项目' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('radio', { name: /2D 项目/ }).click();
    await dialog.getByLabel('工程名').fill('E2E 冒烟工程');
    await dialog.getByRole('button', { name: '创建并打开' }).click();

    // 3) 编辑器壳：TopBar 可见
    await expect(page.locator('.ff-shell')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.ff-topbar')).toBeVisible();

    // 4) 左侧 dock：积木调色板出现（核心积木类 + 模板预置类库已装载）
    const palette = page.locator('[data-ff-palette-root]');
    await expect(palette).toBeVisible();
    // 类清单：核心「事件」+ 2D 模板预置的 lib-math「向量」（证明内置类库已装载）
    await expect(palette.getByRole('button', { name: /^事件/ })).toBeVisible();
    await expect(palette.getByRole('button', { name: /^向量/ })).toBeVisible();
    // 六个核心类 + 2D 模板类库（lib-2d-essentials 6 类 + lib-math 4 类）全部入册
    const sectionCount = await palette.locator('.ff-palette__section').count();
    expect(sectionCount).toBeGreaterThanOrEqual(16);
    // 首节（事件）积木直接可见：useViewportFade 观察建立时同步兜底判定
    //（挂载即在视口内的元素首帧揭示，不依赖 IO 首回调时序）。
    // 此前 headless 下 IO 首回调晚于文档滚动、首节 visible 卡 false，
    // 曾以「只断言 section 存在」绕过 —— 现恢复直接断言。
    const eventSection = palette.locator('.ff-palette__section[data-class-id="ff.event"]');
    const eventBlocks = eventSection.locator('.ff-palette__block');
    await expect(eventBlocks.first()).toBeVisible();
    expect(await eventBlocks.count()).toBeGreaterThan(0);
    // 滚动调色板后其他节同样揭示（内部滚动容器；200px 提前量）
    const vectorSection = palette.locator('.ff-palette__section[data-class-id="ff.vector"]');
    await vectorSection.scrollIntoViewIfNeeded();
    await expect(vectorSection.locator('.ff-palette__block').first()).toBeVisible();

    // 5) 工作区面板存在（center 贡献面板挂载；未注册时显示占位而非崩溃）
    await expect(page.locator('.ff-shell__body')).toBeVisible();
  });

  test('项目管理器：设置对话框可打开关闭（壳层 modal 面板）', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.ff-pm')).toBeVisible();
    await page.getByRole('button', { name: '设置' }).click();
    const settings = page.locator('.ff-dialog').filter({ hasText: '设置' }).first();
    await expect(settings).toBeVisible();
    // Esc 关闭后回到项目管理器
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden();
    await expect(page.locator('.ff-pm')).toBeVisible();
  });
});
