/**
 * T-SRC-05 图像源增量 E2E（v1.3）。
 *
 * 覆盖：默认源唯一且不可删除、源 CRUD 与级联、两级导航分组隔离、
 * 工作台显式运行输入（引擎实参一致）、selectedId 回退生命线、
 * 快速切项目竞态、删源后显式输入清空。
 *
 * 红线：不修改 e2e/usecases.spec.ts / e2e/full-workflow.spec.ts 及其冻结可访问名；
 * 新增控件一律使用新文案（新建图像源 / 创建图像源 / 运行输入图像源 等）。
 */
import { expect, test, type Page } from '@playwright/test';
import {
  addTool,
  createProject,
  createSource,
  disableNativePicker,
  gotoHash,
  projectPicker,
  readDbSnapshot,
  readEngineRequests,
  recordEngineRequests,
  renameSource,
  selectImageViaLightbox,
  selectNamedImageViaLightbox,
  selectSource,
  sourceRows,
  switchProject,
  uploadImage,
  uploadNamedImage,
} from './helpers';

/** 打开图像源页（侧栏 SPA 链接，文案为冻结值）。 */
async function openImagesPage(page: Page): Promise<void> {
  await page.getByRole('link', { name: '图像源' }).click();
}

/** 在工作台显式选择「源 + 图」（两个 combobox 的 aria-label 为新增值）。 */
async function setRunInput(page: Page, sourceName: string, fileName: string): Promise<void> {
  await page.getByRole('combobox', { name: '运行输入图像源', exact: true }).click();
  await page.getByRole('option', { name: sourceName, exact: true }).click();
  await page.getByRole('combobox', { name: '运行输入图像', exact: true }).click();
  await page.getByRole('option', { name: fileName, exact: true }).click();
  await expect(page.getByRole('combobox', { name: '运行输入图像', exact: true })).toContainText(
    fileName,
  );
}

/** 缩略图卡片边框色：未选中/已选中两种状态不同，可观察 selectedId 归属。 */
function thumbBorder(page: Page, fileName: string) {
  return page
    .getByRole('img', { name: fileName })
    .locator('..')
    .evaluate((element) => getComputedStyle(element).borderColor);
}

/** 在标注画布上真实拖拽出一个矩形（沿用 UC-04 的冻结交互路径）。 */
async function drawAnnotation(page: Page): Promise<void> {
  await page.getByText('矩形标注', { exact: true }).click();
  const canvas = page.locator('canvas');
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  if (box === null) {
    throw new Error('标注画布未渲染，无法获取边界');
  }
  const x = box.x + box.width * 0.35;
  const y = box.y + box.height * 0.35;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 120, y + 90, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('[data-testid^="annotation-item-"]')).toHaveCount(1);
}

test.describe('vision-studio 图像源增量场景（T-SRC-05）', () => {
  test.beforeEach(async ({ page }) => {
    await disableNativePicker(page);
    await recordEngineRequests(page);
  });

  test('SRC-01 新建项目后恰好一个默认源，且默认源不可删除', async ({ page }) => {
    // Arrange：全新 context 建项目
    await gotoHash(page, '#/projects');
    await createProject(page, '默认源项目');
    await gotoHash(page, '#/images');

    // Assert：UI 左侧仅一条源，带「默认」徽标，删除按钮禁用
    await expect(sourceRows(page)).toHaveCount(1);
    const row = sourceRows(page).first();
    await expect(row).toContainText('默认图像源');
    await expect(row).toContainText('默认');
    await expect(row).toHaveClass(/Mui-selected/);
    await expect(row.getByRole('button', { name: '删除图像源' })).toBeDisabled();

    // Assert：持久化层同样只有一条 isDefault 源
    const snapshot = await readDbSnapshot(page);
    expect(snapshot.sources).toHaveLength(1);
    expect(snapshot.sources[0].isDefault).toBe(true);
  });

  test('SRC-02 源创建/重命名/删除：确认文案含名称与图片数，级联清图与标注', async ({ page }) => {
    await gotoHash(page, '#/projects');
    await createProject(page, '源CRUD项目');
    await gotoHash(page, '#/images');

    // Act：创建第二源 → 重命名，确认名称可改且 isDefault 不受影响
    await createSource(page, '源B');
    await expect(sourceRows(page)).toHaveCount(2);
    await renameSource(page, '源B', '源B-改名');
    await selectSource(page, '源B-改名');
    await uploadNamedImage(page, 'b-pic.png');

    // 给该图写一条真实标注，供级联清理断言
    await selectNamedImageViaLightbox(page, 'b-pic.png');
    await page.getByRole('link', { name: '标注工作台' }).click();
    await expect(page.getByText('1 / 1', { exact: true })).toBeVisible();
    await drawAnnotation(page);
    await openImagesPage(page);

    // Act：删除非默认源，二次确认应明示源名与图片数
    await sourceRows(page)
      .filter({ hasText: '源B-改名' })
      .getByRole('button', { name: '删除图像源' })
      .click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('源B-改名');
    await expect(dialog).toContainText('1 张图片');
    await dialog.getByRole('button', { name: '删除', exact: true }).click();

    // Assert：源行/缩略图/标注/缩略图二进制全部消失，默认源保留
    await expect(sourceRows(page)).toHaveCount(1);
    await expect(page.getByRole('img', { name: 'b-pic.png' })).toHaveCount(0);
    const snapshot = await readDbSnapshot(page);
    expect(snapshot.sources).toHaveLength(1);
    expect(snapshot.images).toHaveLength(0);
    expect(snapshot.counts.thumbs).toBe(0);
    expect(snapshot.counts.annotations).toBe(0);
  });

  test('SRC-03 两级导航：上传落入当前源，缩略图按源分组且跨源不可见', async ({ page }) => {
    await gotoHash(page, '#/projects');
    await createProject(page, '两级项目');
    await gotoHash(page, '#/images');
    await createSource(page, '第二源', '图集');

    // Act：默认源上传 A，第二源上传 B
    await selectSource(page, '默认图像源');
    await uploadNamedImage(page, 'default-pic.png');
    await selectSource(page, '第二源');
    await uploadNamedImage(page, 'second-pic.png');

    // Assert：当前为第二源，只看到 B；两侧计数均为 1
    await expect(page.getByRole('img', { name: 'second-pic.png' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'default-pic.png' })).toHaveCount(0);
    await expect(sourceRows(page).filter({ hasText: '默认图像源' })).toContainText('1 张图片');
    await expect(sourceRows(page).filter({ hasText: '第二源' })).toContainText('1 张图片');

    // Act + Assert：切回默认源，A 出现且 B 不可见
    await selectSource(page, '默认图像源');
    await expect(page.getByRole('img', { name: 'default-pic.png' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'second-pic.png' })).toHaveCount(0);

    // Assert：持久化层两张图分属两个源
    const snapshot = await readDbSnapshot(page);
    expect(snapshot.images).toHaveLength(2);
    const byName = new Map(snapshot.images.map((image) => [image.fileName, image.sourceId]));
    expect(byName.get('default-pic.png')).toBeDefined();
    expect(byName.get('second-pic.png')).toBeDefined();
    expect(byName.get('default-pic.png')).not.toBe(byName.get('second-pic.png'));
  });

  test('SRC-04 工作台显式选源选图：运行整线，引擎实参 imageId 与所选图一致', async ({ page }) => {
    await gotoHash(page, '#/projects');
    await createProject(page, '显式输入项目');
    await gotoHash(page, '#/images');
    await uploadNamedImage(page, 'chosen.png');
    await uploadNamedImage(page, 'decoy.png');
    // 灯箱点选留下 selectedId=decoy.png；显式选择必须优先于它
    await selectNamedImageViaLightbox(page, 'decoy.png');
    await page.getByRole('link', { name: '工具流画布' }).click();
    await addTool(page, '阈值分割');

    const snapshot = await readDbSnapshot(page);
    const chosenId = snapshot.images.find((image) => image.fileName === 'chosen.png')?.id;
    const decoyId = snapshot.images.find((image) => image.fileName === 'decoy.png')?.id;
    expect(chosenId).toBeDefined();
    expect(decoyId).toBeDefined();

    await setRunInput(page, '默认图像源', 'chosen.png');
    await page.getByRole('button', { name: '运行整条流水线' }).click();

    // Assert：节点完成且有结果预览
    const node = page.locator('.react-flow__node').filter({ hasText: '阈值分割' }).first();
    await expect(node.getByText('完成', { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('结果预览', { exact: true })).toBeVisible();

    // Assert：引擎实参（= runningImageId）是显式选中的 chosen.png，而非 selectedId 的 decoy.png
    const requests = await readEngineRequests(page);
    const run = requests.filter((request) => request.type === 'runPipeline').pop();
    expect(run, '应记录到一次 runPipeline 引擎请求').toBeDefined();
    expect(run?.imageId).toBe(chosenId);
    expect(run?.imageId).not.toBe(decoyId);
  });

  test('SRC-04b 回退生命线：灯箱点选 → SPA 导航画布 → 运行仍成功且用选中图', async ({ page }) => {
    await gotoHash(page, '#/projects');
    await createProject(page, '回退项目');
    await gotoHash(page, '#/images');
    await uploadImage(page); // 冻结文件名 e2e-sample.png
    await selectImageViaLightbox(page);
    // SPA 导航（非整页 reload）保留 selectedId
    await page.getByRole('link', { name: '工具流画布' }).click();
    await addTool(page, '阈值分割');

    const snapshot = await readDbSnapshot(page);
    const selectedId = snapshot.images.find((image) => image.fileName === 'e2e-sample.png')?.id;
    expect(selectedId).toBeDefined();
    // 工作台未显式选图：图片下拉应保持空值占位
    await expect(page.getByRole('combobox', { name: '运行输入图像', exact: true })).toContainText(
      '运行输入图像',
    );

    await page.getByRole('button', { name: '运行整条流水线' }).click();
    const node = page.locator('.react-flow__node').filter({ hasText: '阈值分割' }).first();
    await expect(node.getByText('完成', { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('结果预览', { exact: true })).toBeVisible();

    const requests = await readEngineRequests(page);
    const run = requests.filter((request) => request.type === 'runPipeline').pop();
    expect(run?.imageId).toBe(selectedId);
  });

  test('SRC-06 快速连续切项目 A→B→A：列表/当前源/选中态最终属于 A', async ({ page }) => {
    // Arrange：A、B 各一张图，且各自留下选中态
    await gotoHash(page, '#/projects');
    await createProject(page, '项目 A');
    await gotoHash(page, '#/images');
    await uploadNamedImage(page, 'a-pic.png');
    const unselectedBorder = await thumbBorder(page, 'a-pic.png');
    await page.getByRole('img', { name: 'a-pic.png' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '关闭' }).click();
    const selectedBorder = await thumbBorder(page, 'a-pic.png');
    expect(selectedBorder).not.toBe(unselectedBorder);

    await gotoHash(page, '#/projects');
    await createProject(page, '项目 B');
    await gotoHash(page, '#/images');
    await uploadNamedImage(page, 'b-pic.png');

    // Act：顶栏快速切换 A→B→A，不等待中间态完全静止
    await gotoHash(page, '#/pipeline');
    await expect(projectPicker(page)).toContainText('项目 B');
    await switchProject(page, '项目 A');
    await switchProject(page, '项目 B');
    await switchProject(page, '项目 A');

    // Assert：最终图像列表、当前源、选中态均属于 A
    await openImagesPage(page);
    await expect(page.getByRole('img', { name: 'a-pic.png' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'b-pic.png' })).toHaveCount(0);
    await expect(sourceRows(page)).toHaveCount(1);
    await expect(sourceRows(page).first()).toContainText('1 张图片');
    await expect.poll(() => thumbBorder(page, 'a-pic.png')).toBe(unselectedBorder);

    // Assert：切项目的显式输入复位，无跨项目残留
    await page.getByRole('link', { name: '工具流画布' }).click();
    await expect(page.getByRole('combobox', { name: '运行输入图像', exact: true })).toContainText(
      '运行输入图像',
    );
  });

  test('SRC-02/04 删除源后其图片消失，显式运行输入被清空', async ({ page }) => {
    await gotoHash(page, '#/projects');
    await createProject(page, '删源联动项目');
    await gotoHash(page, '#/images');
    await createSource(page, '临时源');
    await selectSource(page, '临时源');
    await uploadNamedImage(page, 'temp-pic.png');
    await selectNamedImageViaLightbox(page, 'temp-pic.png');

    // 工作台显式选中临时源下的图
    await page.getByRole('link', { name: '工具流画布' }).click();
    await addTool(page, '阈值分割');
    await setRunInput(page, '临时源', 'temp-pic.png');

    // Act：回到图像页删除该源
    await openImagesPage(page);
    await sourceRows(page)
      .filter({ hasText: '临时源' })
      .getByRole('button', { name: '删除图像源' })
      .click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('临时源');
    await expect(dialog).toContainText('1 张图片');
    await dialog.getByRole('button', { name: '删除', exact: true }).click();
    await expect(page.getByRole('img', { name: 'temp-pic.png' })).toHaveCount(0);

    // Assert：显式源/图选择复位（源回退当前默认源，图为空占位）
    await page.getByRole('link', { name: '工具流画布' }).click();
    await expect(page.getByRole('combobox', { name: '运行输入图像源', exact: true })).toContainText(
      '默认图像源',
    );
    const imageSelect = page.getByRole('combobox', { name: '运行输入图像', exact: true });
    await expect(imageSelect).toContainText('运行输入图像');
    await expect(imageSelect).not.toContainText('temp-pic.png');

    // 运行应因无输入而中止：既不产生引擎请求，也不出现结果预览
    const before = (await readEngineRequests(page)).length;
    await page.getByRole('button', { name: '运行整条流水线' }).click();
    await expect(page.getByText('运行前请先选择输入图像', { exact: true })).toBeVisible();
    expect((await readEngineRequests(page)).length).toBe(before);
    await expect(page.getByText('结果预览', { exact: true })).toHaveCount(0);
  });
});
