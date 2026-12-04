/**
 * 播放器式批量运行（gallery）E2E 用例（UC-G1 ~ UC-G7）。
 *
 * 覆盖范围：
 * - UC-G1 布局与初始状态：控制条图标按钮可访问名 + 进度 `1 / N` + gallery 标题与缩略图；
 * - UC-G2 单击缩略图仅选中（250ms 延迟落定、主色边框高亮），不触发引擎请求；
 * - UC-G3 双击缩略图单张运行该图（吞掉挂起单击），以引擎请求 imageId 与格子
 *   data-image-id 逐字比对（小图运行 <5ms，React 批处理下 running 态不可观测，
 *   见 full-workflow.spec.ts 教训，故以引擎实参为权威证据）；
 * - UC-G4 上一张/下一张只移动选中位置（主色边框迁移）不运行，且首尾回绕；
 * - UC-G5 连续运行从当前张逐张推进 ≥3 张（真实引擎请求计数），Loop 着色、
 *   暂停挂起、继续按原方向恢复；
 * - UC-G6 停止批量运行立即 cancel，mode 复位（停止按钮禁用、播放/连续恢复可用）；
 * - UC-G7 空画布运行给出 toast「画布为空，请先添加工具块」，不静默。
 *
 * 断言证据分层（重要）：
 * - 「引擎请求记录」（recordEngineRequests 被动包裹 Worker.postMessage）证明“运行了哪几张/
 *   运行了几张”，不依赖转瞬即逝的 running 视觉态；
 * - 「持久视觉指示」证明可观测状态：完成张角标 aria（`（已完成）`）、选中张主色边框
 *   （PRD 行为②）、连续运行提示文本、按钮 disabled/合并联动（BatchRunBar 按 mode 渲染）。
 *
 * 红线遵循：图片用代码内嵌 32×32 PNG Buffer 注入（不新增二进制入库）、
 * 不注入 CSS、不替换 Worker，全部走真实 DOM / 鼠标事件。
 */
import { expect, test, type Page } from '@playwright/test';
import {
  addTool,
  createProject,
  disableNativePicker,
  gotoHash,
  projectPicker,
  readEngineRequests,
  recordEngineRequests,
  selectNamedImageViaLightbox,
  uploadNamedImage,
  type E2eEngineRequest,
} from './helpers';

/**
 * 读取引擎「整线运行」请求（type === 'runPipeline'）。
 * 注意：recordEngineRequests 包裹 Worker.prototype.postMessage，会连 SQLite worker
 * 的 open/exec 消息一起记录（项目内有两个 Worker），本 spec 的计数/序列断言只认
 * runPipeline 类型，排除存储层噪声。
 */
async function readPipelineRuns(page: Page): Promise<E2eEngineRequest[]> {
  const all = await readEngineRequests(page);
  return all.filter((req) => req.type === 'runPipeline');
}

/** 颜色归一化：6 位 hex → `rgb(r, g, b)`（getComputedStyle 与 CSS 变量原始值可比较）。 */
function normalizeColor(value: string): string {
  const v = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{6})$/.exec(v);
  if (hex !== null) {
    const n = Number.parseInt(hex[1] ?? '000000', 16);
    return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
  }
  return v;
}

/** 上传三张命名图（g-alpha.png / g-bravo.png / g-charlie.png），并选中第一张。 */
async function uploadThreeImages(page: Page): Promise<void> {
  await uploadNamedImage(page, 'g-alpha.png');
  await uploadNamedImage(page, 'g-bravo.png');
  await uploadNamedImage(page, 'g-charlie.png');
  // 冻结 helper selectImageViaLightbox 硬编码 e2e-sample.png，命名图必须走带名版本
  await selectNamedImageViaLightbox(page, 'g-alpha.png');
}

/** 播放器批量运行公共前置：项目 + 三张图 + 一个阈值节点，进入画布并等待 gallery 就绪。 */
async function setupGalleryWorkbench(page: Page, projectName: string): Promise<void> {
  await gotoHash(page, '#/projects');
  await createProject(page, projectName);
  await gotoHash(page, '#/images');
  await uploadThreeImages(page);
  // 用 SPA 链接进入画布（非整页 reload），保留 imageStore.selectedId
  await page.getByRole('link', { name: '工具流画布' }).click();
  await expect(projectPicker(page)).toContainText(projectName);
  await addTool(page, '阈值分割');
  // gallery 就绪：标题 + 三格缩略图 + 进度 x / 3
  await expect(page.getByText('图像播放器', { exact: true })).toBeVisible();
  await expect(galleryCells(page)).toHaveCount(3);
  await expect(galleryCell(page, 'g-alpha.png')).toBeVisible();
  await expect(galleryCell(page, 'g-bravo.png')).toBeVisible();
  await expect(galleryCell(page, 'g-charlie.png')).toBeVisible();
  await expect(progressText(page)).toHaveText(/^\d+ \/ 3$/);
}

/** gallery 某张缩略图（button 角色，aria-label = 运行图像 {name}，可能带状态后缀）。 */
function galleryCell(page: Page, fileName: string) {
  return page.getByRole('button', { name: new RegExp(`^运行图像 ${fileName}`) });
}

/** gallery 缩略图全部格子。 */
function galleryCells(page: Page) {
  return page.getByRole('button', { name: /^运行图像 / });
}

/**
 * 读取 gallery 当前真实显示顺序（文件名数组，index = 列表位置）。
 * 图像列表按 createdAt 降序（最后上传的在最前），用例不得硬编码上传顺序。
 */
async function galleryOrder(page: Page): Promise<string[]> {
  const labels = await page.getByRole('button', { name: /^运行图像 / }).all();
  const names: string[] = [];
  for (const label of labels) {
    const aria = (await label.getAttribute('aria-label')) ?? '';
    const match = /^运行图像 (.+?)(?:（.+）)?$/.exec(aria);
    if (match?.[1] !== undefined) {
      names.push(match[1]);
    }
  }
  return names;
}

/** gallery 某格的 data-image-id（ImageGalleryStrip 外层包装 div 暴露，用于引擎实参比对）。 */
async function cellImageId(page: Page, fileName: string): Promise<string> {
  const id = await page
    .locator('div[data-image-id]')
    .filter({ has: galleryCell(page, fileName) })
    .getAttribute('data-image-id');
  if (id === null) {
    throw new Error(`未找到 ${fileName} 的 data-image-id`);
  }
  return id;
}

/** 控制条进度文本（`{current} / {total}`）。 */
function progressText(page: Page) {
  return page.getByText(/^\d+ \/ \d+$/);
}

/** 「运行当前图像」主按钮（idle 态显示播放图标）。 */
function playButton(page: Page) {
  return page.getByRole('button', { name: '运行当前图像' });
}

/** 连续运行按钮（Loop 图标）。 */
function loopButton(page: Page) {
  return page.getByRole('button', { name: '连续运行' });
}

/**
 * 断言某张缩略图处于主色边框选中态 / 默认态（PRD 行为②「主色边框高亮」）。
 * ImageGalleryStrip 的格子边框：选中 = var(--vs-primary-main, #1976d2)（运行色同），
 * 默认 = var(--vs-divider)。注意：--vs-primary-main 在 tokens.ts 中无对应定义
 * （token 名为 --vs-primary），组件实际渲染的是 fallback #1976d2 —— 该源码问题
 * 单独上报，本断言只验证「选中 ↔ 边框色切换」的行为本身，不把具体色值编码进用例。
 */
async function expectCellSelected(page: Page, fileName: string, selected: boolean): Promise<void> {
  // 轮询边框色：点击后 React 提交样式有微小延迟，单次采样存在竞态（首轮实测踩坑）
  await expect
    .poll(
      async () => {
        const borderColor = normalizeColor(
          await galleryCell(page, fileName).evaluate((el) => getComputedStyle(el).borderTopColor),
        );
        const divider = normalizeColor(
          await page.evaluate(() =>
            getComputedStyle(document.documentElement).getPropertyValue('--vs-divider'),
          ),
        );
        return borderColor === divider ? 'default' : 'selected';
      },
      { timeout: 5_000 },
    )
    .toBe(selected ? 'selected' : 'default');
}

/** 等待引擎 runPipeline 请求计数达到目标值（轮询，供暂停/停止前的推进确认）。 */
async function waitForPipelineRunCount(page: Page, atLeast: number): Promise<void> {
  await expect
    .poll(async () => (await readPipelineRuns(page)).length, { timeout: 15_000 })
    .toBeGreaterThanOrEqual(atLeast);
}

test.describe('vision-studio 播放器式批量运行（gallery）', () => {
  test.beforeEach(async ({ page }) => {
    await disableNativePicker(page);
    await recordEngineRequests(page);
  });

  test('UC-G1 布局与初始状态：控制条按钮齐备 + 进度 1 / 3 + gallery 标题与三格缩略图', async ({
    page,
  }) => {
    await setupGalleryWorkbench(page, '画廊布局项目');

    // 控制条图标按钮的可访问名逐字校验（aria-label 冻结口径）
    const controlNames = [
      '运行到第一张',
      '上一张',
      '运行当前图像',
      '停止批量运行',
      '下一张',
      '运行到最后一张',
      '连续运行',
    ];
    for (const name of controlNames) {
      await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
    }

    // 初始态按钮联动：播放可用；停止禁用（mode=idle）；连续/上一张/下一张可用；
    // Loop 未激活不着色（无 colorPrimary class）
    await expect(playButton(page)).toBeEnabled();
    await expect(page.getByRole('button', { name: '停止批量运行' })).toBeDisabled();
    await expect(loopButton(page)).toBeEnabled();
    await expect(loopButton(page)).not.toHaveClass(/MuiIconButton-colorPrimary/);
    await expect(page.getByRole('button', { name: '上一张' })).toBeEnabled();
    await expect(page.getByRole('button', { name: '下一张' })).toBeEnabled();
    // 非连续/挂起模式下不应出现「暂停/继续」合并按钮
    await expect(page.getByRole('button', { name: '暂停批量运行' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '继续批量运行' })).toHaveCount(0);

    // 初始进度：currentIndex=-1 → 显示 `1 / 3`
    await expect(progressText(page)).toHaveText('1 / 3');

    // gallery：标题 + 三格缩略图（aria 前缀「运行图像」+ 文件名）
    await expect(page.getByText('图像播放器', { exact: true })).toBeVisible();
    await expect(galleryCells(page)).toHaveCount(3);
    for (const name of ['g-alpha.png', 'g-bravo.png', 'g-charlie.png']) {
      await expect(galleryCell(page, name)).toBeVisible();
    }

    // —— 抽查（T-G2 R2）：暗色主题下格子边框随 --vs-* token 变化，不落 fallback 硬编码 ——
    // P3 修复前组件引用不存在的 --vs-primary-main，边框恒为 fallback #1976d2；
    // 修复后应随主题 token：浅色选中边框 ≠ #1976d2，切深色后默认边框跟随深色 --vs-divider。
    const FALLBACK_PRIMARY = normalizeColor('#1976d2');
    const lightSelected = normalizeColor(
      await galleryCell(page, 'g-alpha.png').evaluate((el) => getComputedStyle(el).borderTopColor),
    );
    expect(lightSelected, '浅色选中边框不应是 fallback 硬编码 #1976d2').not.toBe(FALLBACK_PRIMARY);
    await page.getByRole('button', { name: '切换到深色模式' }).click();
    const darkDivider = normalizeColor(
      await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--vs-divider'),
      ),
    );
    await expect
      .poll(
        async () =>
          normalizeColor(
            await galleryCell(page, 'g-bravo.png').evaluate((el) => getComputedStyle(el).borderTopColor),
          ),
        { timeout: 5_000 },
      )
      .toBe(darkDivider);
    expect(darkDivider, '深色 --vs-divider 应与浅色不同（主题确实切换）').not.toBe(
      normalizeColor('#e4e7ec'),
    );
  });

  test('UC-G2 单击缩略图仅选中不运行（主色边框高亮、无引擎请求、节点状态不变）', async ({
    page,
  }) => {
    await setupGalleryWorkbench(page, '单击选中项目');

    // Act：单击第二张（组件内 250ms 延迟落定单击）
    await galleryCell(page, 'g-bravo.png').click();
    await page.waitForTimeout(500);

    // Assert（PRD 行为②）：仅选中——第二张主色边框、第一张恢复默认
    await expectCellSelected(page, 'g-bravo.png', true);
    await expectCellSelected(page, 'g-alpha.png', false);

    // 且不运行：引擎零请求 + 节点未点亮 + 无运行/守卫提示
    expect((await readPipelineRuns(page)).length, '单击不应触发引擎请求').toBe(0);
    await expect(page.locator('.react-flow__node').getByText('完成', { exact: true })).toHaveCount(0);
    await expect(page.getByText('工具流运行中', { exact: false })).toHaveCount(0);
    await expect(page.getByText('运行前请先选择输入图像', { exact: true })).toHaveCount(0);
  });

  test('UC-G3 双击缩略图单张运行该图（引擎请求 imageId 精确比对 + 完成角标）', async ({
    page,
  }) => {
    await setupGalleryWorkbench(page, '双击运行项目');

    // 双击第二张：应吞掉挂起单击并立即单张运行该图
    const bravoId = await cellImageId(page, 'g-bravo.png');
    await galleryCell(page, 'g-bravo.png').dblclick();

    // 权威证据：引擎收到 runPipeline 请求且 imageId 与双击格子的 data-image-id 一致
    await expect
      .poll(async () => (await readPipelineRuns(page)).length, { timeout: 30_000 })
      .toBe(1);
    const requests = await readPipelineRuns(page);
    expect(requests[0]?.type).toBe('runPipeline');
    expect(requests[0]?.imageId, '引擎实参应为双击的那张').toBe(bravoId);

    // 单张完成后节点点亮「完成」+ gallery 出现完成角标 aria（持久视觉指示）
    const node = page.locator('.react-flow__node').filter({ hasText: '阈值分割' }).first();
    await expect(node.getByText('完成', { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: '运行图像 g-bravo.png（已完成）' })).toBeVisible();

    // 进度显示被单张运行定位到双击那张：2 / 3
    await expect(progressText(page)).toHaveText('2 / 3');

    // 单张完成后回 idle：停止按钮禁用、播放按钮恢复可用
    await expect(page.getByRole('button', { name: '停止批量运行' })).toBeDisabled();
    await expect(playButton(page)).toBeEnabled();
  });

  test('UC-G4 上一张/下一张只移动选中位置不运行（含首尾回绕）', async ({ page }) => {
    await setupGalleryWorkbench(page, '前后跳转项目');

    // 读取真实列表顺序（createdAt 降序：charlie, bravo, alpha），不硬编码上传顺序
    const order = await galleryOrder(page);
    expect(order).toHaveLength(3);
    const [first, second, third] = order;

    // 初始：selectedId = alpha（灯箱选中，即第三格），currentIndex=-1 → 进度显示 1 / 3
    await expect(progressText(page)).toHaveText('1 / 3');
    await expectCellSelected(page, third ?? '', true);
    await expectCellSelected(page, first ?? '', false);
    expect((await readPipelineRuns(page)).length).toBe(0);

    // Act + Assert：下一张（未定位时 base 从列表头起算，+1 → 列表第 2 格）→ bravo 选中，进度 2 / 3
    await page.getByRole('button', { name: '下一张' }).click();
    await expectCellSelected(page, second ?? '', true);
    await expectCellSelected(page, third ?? '', false);
    await expect(progressText(page)).toHaveText('2 / 3');
    expect((await readPipelineRuns(page)).length, '跳转不应触发引擎请求').toBe(0);

    // Act + Assert：下一张 → 第三格 alpha 选中，进度 3 / 3（不运行）
    await page.getByRole('button', { name: '下一张' }).click();
    await expectCellSelected(page, third ?? '', true);
    await expect(progressText(page)).toHaveText('3 / 3');
    expect((await readPipelineRuns(page)).length).toBe(0);

    // Act + Assert：在尾格再「下一张」→ 回绕到第一格（进度 1 / 3）
    await page.getByRole('button', { name: '下一张' }).click();
    await expectCellSelected(page, first ?? '', true);
    await expect(progressText(page)).toHaveText('1 / 3');

    // Act + Assert：在首格「上一张」→ 回绕到第三格（进度 3 / 3）
    await page.getByRole('button', { name: '上一张' }).click();
    await expectCellSelected(page, third ?? '', true);
    await expect(progressText(page)).toHaveText('3 / 3');

    // 全程零引擎请求 + 节点未点亮（跳转绝不运行）
    expect((await readPipelineRuns(page)).length, '回绕跳转不应触发引擎请求').toBe(0);
    await expect(page.locator('.react-flow__node').getByText('完成', { exact: true })).toHaveCount(0);
  });

  test('UC-G5 连续运行从当前张逐张推进 ≥3 张：Loop 着色 → 暂停挂起 → 继续恢复', async ({
    page,
  }) => {
    await setupGalleryWorkbench(page, '连续运行项目');

    // Act：点击「连续运行」启动循环
    await loopButton(page).click();

    // Assert：Loop 激活着色（colorPrimary class 与 disabled 无关，稳定可断言）
    await expect(loopButton(page)).toHaveClass(/MuiIconButton-colorPrimary/);
    // 进入连续模式：「暂停批量运行」合并按钮出现、提示文本「批量运行中」、停止可用
    await expect(page.getByRole('button', { name: '暂停批量运行' })).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText('批量运行中', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '停止批量运行' })).toBeEnabled();

    // 连续推进 ≥3 张：真实引擎请求计数轮询（小图每张 <5ms，计数稳定不依赖 running 视觉态）
    await waitForPipelineRunCount(page, 3);
    const requests = await readPipelineRuns(page);
    expect(requests.length).toBeGreaterThanOrEqual(3);
    // 从当前张（选中的第一张 alpha）开始，且各张 imageId 互不相同（逐张推进的直接证据）
    const alphaId = await cellImageId(page, 'g-alpha.png');
    expect(requests[0]?.imageId).toBe(alphaId);
    const imageIds = requests.map((req) => req.imageId);
    expect(new Set(imageIds).size).toBeGreaterThanOrEqual(3);

    // Act：暂停（当前张跑完后挂起）
    await page.getByRole('button', { name: '暂停批量运行' }).click();
    // 挂起完成锚点：「继续批量运行」按钮只在 mode=paused 时渲染。
    // 注意：「批量运行已暂停」提示仅在 pauseRequested 挂起请求窗口内显示（当前张仍在跑），
    // 挂起生效后实现清 pauseRequested、提示随之消失——故不作为挂起态断言（实测踩坑）。
    await expect(page.getByRole('button', { name: '继续批量运行' })).toBeVisible({
      timeout: 15_000,
    });
    // paused 态不再显示「批量运行中」运行提示
    await expect(page.getByText('批量运行中', { exact: true })).toHaveCount(0);

    // Assert：挂起后请求计数封顶（1s 内不再增长）
    const pausedCount = (await readPipelineRuns(page)).length;
    await page.waitForTimeout(1_000);
    expect((await readPipelineRuns(page)).length).toBe(pausedCount);
    // paused 态渲染「继续批量运行」按钮，暂停按钮消失，停止仍可用
    await expect(page.getByRole('button', { name: '继续批量运行' })).toBeVisible();
    await expect(page.getByRole('button', { name: '暂停批量运行' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '停止批量运行' })).toBeEnabled();

    // Act：继续（从下一张按原方向恢复）
    const beforeResume = (await readPipelineRuns(page)).length;
    await page.getByRole('button', { name: '继续批量运行' }).click();

    // Assert：恢复后请求计数继续增长（+2 以上）
    await waitForPipelineRunCount(page, beforeResume + 2);
    expect((await readPipelineRuns(page)).length).toBeGreaterThan(beforeResume);
  });

  test('UC-G6 停止批量运行立即 cancel：状态复位、引擎请求不再增长', async ({ page }) => {
    await setupGalleryWorkbench(page, '停止运行项目');

    // Act：启动连续运行，推进 ≥2 张后点击「停止批量运行」
    await loopButton(page).click();
    await expect(page.getByRole('button', { name: '暂停批量运行' })).toBeVisible({
      timeout: 10_000,
    });
    await waitForPipelineRunCount(page, 2);
    await page.getByRole('button', { name: '停止批量运行' }).click();

    // Assert：mode 复位 idle——暂停/继续合并按钮消失、停止禁用、播放与连续恢复可用
    await expect(page.getByRole('button', { name: '暂停批量运行' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '继续批量运行' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '停止批量运行' })).toBeDisabled();
    await expect(playButton(page)).toBeEnabled();
    await expect(loopButton(page)).toBeEnabled();

    // 引擎请求封顶：停止后 1s 内不再增长（cancel 生效）
    const stopCount = (await readPipelineRuns(page)).length;
    await page.waitForTimeout(1_000);
    expect((await readPipelineRuns(page)).length).toBe(stopCount);

    // gallery 回到可选状态：单击仍可换选且无副作用
    await galleryCell(page, 'g-charlie.png').click();
    await page.waitForTimeout(400);
    await expectCellSelected(page, 'g-charlie.png', true);
    expect((await readPipelineRuns(page)).length).toBe(stopCount);
  });

  test('UC-G7 空画布运行提示 toast「画布为空，请先添加工具块」不静默', async ({ page }) => {
    // 前置：项目 + 三张图（无任何节点）→ gallery 仍显示全部三张
    await gotoHash(page, '#/projects');
    await createProject(page, '空画布提示项目');
    await gotoHash(page, '#/images');
    await uploadThreeImages(page);
    await page.getByRole('link', { name: '工具流画布' }).click();
    await expect(projectPicker(page)).toContainText('空画布提示项目');
    await expect(page.getByText('图像播放器', { exact: true })).toBeVisible();
    await expect(galleryCells(page)).toHaveCount(3);

    // Act：无节点时点击播放
    await playButton(page).click();

    // Assert：toast 提示可见且文案精确匹配（MESSAGES.PIPELINE_EMPTY_CANVAS）
    await expect(page.getByText('画布为空，请先添加工具块', { exact: true })).toBeVisible();
    // 无引擎请求（守卫拦截），gallery 与控制条不受影响
    expect((await readPipelineRuns(page)).length).toBe(0);
    await expect(page.getByText('图像播放器', { exact: true })).toBeVisible();
    await expect(progressText(page)).toHaveText('1 / 3');
  });
});
