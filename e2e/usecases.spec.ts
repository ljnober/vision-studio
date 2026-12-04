/**
 * vision-studio 常见使用场景 E2E 用例（UC-01 ~ UC-09）。
 * 每个用例使用独立 browser context（Playwright 默认隔离），因此 IndexedDB / localStorage 互不污染；
 * beforeEach 注入文件选择器降级脚本，使图片上传可用 setInputFiles 完成。
 */
import { expect, test, type Page } from '@playwright/test';
import {
  addTool,
  createProject,
  disableNativePicker,
  gotoHash,
  projectPicker,
  reloadPage,
  selectImageViaLightbox,
  switchProject,
  uploadImage,
} from './helpers';

/** 打开画布页并确认项目已就绪（顶栏选择器已显示项目名）。 */
async function openPipelineWithProject(page: Page, projectName: string): Promise<void> {
  await gotoHash(page, '#/pipeline');
  await expect(projectPicker(page)).toContainText(projectName);
}

/** 创建项目 → 上传一张测试图 → 选中该图（灯箱开合）。 */
async function prepareProjectWithImage(page: Page, projectName: string): Promise<void> {
  await gotoHash(page, '#/projects');
  await createProject(page, projectName);
  await gotoHash(page, '#/images');
  await uploadImage(page);
  await selectImageViaLightbox(page);
}

test.describe('vision-studio 常见使用场景', () => {
  test.beforeEach(async ({ page }) => {
    await disableNativePicker(page);
  });

  test('UC-01 项目管理：空态 → 新建项目 → 项目卡片与顶栏选择器联动', async ({ page }) => {
    // Arrange：全新 context 进入项目页，应为空态
    await gotoHash(page, '#/projects');
    await expect(page.getByText('暂无项目', { exact: true })).toBeVisible();

    // Act：通过「新建项目」对话框创建项目
    await page.getByRole('button', { name: '新建项目' }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('项目名称').fill('项目 A');
    await dialog.getByRole('button', { name: '创建' }).click();

    // Assert：项目卡片出现，顶栏选择器同步显示
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { name: '项目 A', exact: true })).toBeVisible();
    await expect(projectPicker(page)).toContainText('项目 A');
  });

  test('UC-02 直达深链：新 context 直接访问 #/pipeline 可加载项目列表', async ({ page }) => {
    // Arrange + Act：首次访问直接落在画布页（R-17 回归）
    await gotoHash(page, '#/pipeline');
    await expect(page.getByText('请先选择或创建项目', { exact: true })).toBeVisible();
    await expect(projectPicker(page)).toBeDisabled();

    // 建好项目后再次直达画布页（完整 reload），项目列表应已加载
    await gotoHash(page, '#/projects');
    await createProject(page, '深链项目');
    await gotoHash(page, '#/pipeline');
    await reloadPage(page);

    // Assert：选择器含项目且可展开，画布不再是「未选择项目」引导
    await expect(page.getByText('请先选择或创建项目', { exact: true })).toHaveCount(0);
    const picker = projectPicker(page);
    await expect(picker).toBeEnabled();
    await expect(picker).toContainText('深链项目');
    await picker.click();
    await expect(page.getByRole('option', { name: '深链项目', exact: true })).toBeVisible();
    await page.getByRole('option', { name: '深链项目', exact: true }).click();
    await expect(page.getByText('画布为空', { exact: true })).toBeVisible();
  });

  test('UC-03 图像源：上传 PNG → 缩略图网格 → 灯箱打开与关闭', async ({ page }) => {
    // Arrange
    await gotoHash(page, '#/projects');
    await createProject(page, '图像项目');
    await gotoHash(page, '#/images');

    // Act：上传内存中的 32×32 PNG
    await uploadImage(page);

    // Assert：缩略图可见；点击打开灯箱，再按 aria-label 关闭
    const thumb = page.getByRole('img', { name: 'e2e-sample.png' });
    await expect(thumb).toBeVisible();
    await thumb.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: '关闭' }).click();
    await expect(dialog).toBeHidden();
  });

  test('UC-04 标注工作台：画布拖拽出矩形 → 列表出现 → 删除标注', async ({ page }) => {
    // Arrange：先上传并选中一张图（标注页依赖 imageStore.selectedId）
    await prepareProjectWithImage(page, '标注项目');
    await gotoHash(page, '#/annotate');
    await expect(page.getByText('1 / 1', { exact: true })).toBeVisible();

    // Act：选择矩形工具，在画布上拖出一个矩形
    await page.getByText('矩形标注', { exact: true }).click();
    await expect(page.getByText('暂无标注，请选择左侧工具开始绘制')).toBeVisible();
    const canvas = page.locator('canvas');
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    if (box === null) {
      throw new Error('标注画布未渲染，无法获取边界');
    }
    const startX = box.x + box.width * 0.35;
    const startY = box.y + box.height * 0.35;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 120, startY + 90, { steps: 8 });
    await page.mouse.up();

    // Assert：列表出现一条标注，删除按钮可将其移除
    const items = page.locator('[data-testid^="annotation-item-"]');
    await expect(items).toHaveCount(1);
    // MUI ListItem 本身也带 button role，限定在标注条目内取真正的删除图标按钮
    await items.first().getByRole('button', { name: '删除标注 目标' }).click();
    await expect(items).toHaveCount(0);
  });

  test('UC-05 画布节点与参数：添加两节点 → 改参数 → 刷新后保持', async ({ page }) => {
    // Arrange：创建项目并进入画布
    await gotoHash(page, '#/projects');
    await createProject(page, '参数项目');
    await openPipelineWithProject(page, '参数项目');

    // Act：从工具面板点击两个工具块
    await addTool(page, '阈值分割');
    await addTool(page, '边缘检测');
    await expect(page.locator('.react-flow__node')).toHaveCount(2);
    await expect(page.locator('.react-flow__node').filter({ hasText: '阈值分割' })).toHaveCount(1);
    await expect(page.locator('.react-flow__node').filter({ hasText: '边缘检测' })).toHaveCount(1);

    // 选中阈值节点，用键盘调节第一个 slider（阈值），等待 300ms 防抖落库
    await page.locator('.react-flow__node').filter({ hasText: '阈值分割' }).first().click();
    const slider = page.getByRole('slider').first();
    await expect(slider).toBeVisible();
    const before = await slider.getAttribute('aria-valuenow');
    if (before === null) {
      throw new Error('参数滑块缺少 aria-valuenow');
    }
    const expected = String(Number(before) + 1);
    await slider.focus();
    await slider.press('ArrowRight');
    await expect(page.getByRole('slider').first()).toHaveAttribute('aria-valuenow', expected);
    await page.waitForTimeout(500);

    // Assert：刷新后节点与参数均从 IndexedDB 恢复
    await reloadPage(page);
    await expect(page.locator('.react-flow__node')).toHaveCount(2);
    await page.locator('.react-flow__node').filter({ hasText: '阈值分割' }).first().click();
    await expect(page.getByRole('slider').first()).toHaveAttribute('aria-valuenow', expected);
  });

  test('UC-06 连线与删除：Handle 拖拽连线 → 删源节点后目标保留、边消失', async ({ page }) => {
    // Arrange
    await gotoHash(page, '#/projects');
    await createProject(page, '连线项目');
    await openPipelineWithProject(page, '连线项目');
    await addTool(page, '阈值分割');
    await addTool(page, '边缘检测');

    // Act：从源节点右侧输出 Handle 拖到目标节点左侧输入 Handle
    const source = page.locator('.react-flow__node').filter({ hasText: '阈值分割' }).first();
    const target = page.locator('.react-flow__node').filter({ hasText: '边缘检测' }).first();
    const sourceHandle = source.locator('.react-flow__handle-right').first();
    const targetHandle = target.locator('.react-flow__handle-left').first();
    await expect(sourceHandle).toBeVisible();
    await expect(targetHandle).toBeVisible();
    // dragTo 会派发完整的 pointerdown/move/up 序列，React Flow 才能识别端口连线
    await sourceHandle.dragTo(targetHandle);

    // Assert：边出现
    await expect(page.locator('.react-flow__edge')).toHaveCount(1);

    // Act + Assert：删除源节点（连带删除相邻边），目标节点保留
    await source.click();
    await page.keyboard.press('Delete');
    await expect(page.locator('.react-flow__node')).toHaveCount(1);
    await expect(page.locator('.react-flow__node').filter({ hasText: '边缘检测' })).toHaveCount(1);
    await expect(page.locator('.react-flow__edge')).toHaveCount(0);
  });

  test('UC-07 整线运行与预览：运行阈值节点 → 完成 → 结果预览条 → 弹窗关闭', async ({ page }) => {
    // Arrange：项目 + 图像（已选中）+ 一个阈值节点。
    // 这里用侧栏 SPA 导航进入画布（而非整页 reload），保留 imageStore.selectedId，
    // 否则运行会因「未选择输入图像」而提前返回。
    await gotoHash(page, '#/projects');
    await createProject(page, '流水线项目');
    await gotoHash(page, '#/images');
    await uploadImage(page);
    await selectImageViaLightbox(page);
    await page.getByRole('link', { name: '工具流画布' }).click();
    await expect(projectPicker(page)).toContainText('流水线项目');
    await addTool(page, '阈值分割');

    // Act：运行整条流水线
    await page.getByRole('button', { name: '运行整条流水线' }).click();

    // Assert：节点变为「完成」（WASM 首次加载较慢，单独放宽超时）
    const node = page.locator('.react-flow__node').filter({ hasText: '阈值分割' }).first();
    await expect(node.getByText('完成', { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('结果预览', { exact: true })).toBeVisible();

    // 点击底部预览条缩略图（button 包裹的 img），打开预览弹窗并关闭
    const stripThumb = page
      .locator('button')
      .filter({ has: page.getByRole('img', { name: '阈值分割', exact: true }) })
      .first();
    await stripThumb.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('阈值分割', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: '关闭' }).click();
    await expect(dialog).toBeHidden();
  });

  test('UC-08 空画布与清空回归：空线提示 → 清空确认 → 再添加并刷新仍存在', async ({ page }) => {
    // Arrange
    await gotoHash(page, '#/projects');
    await createProject(page, '清空项目');
    await openPipelineWithProject(page, '清空项目');

    // Assert：空画布时「运行整条流水线」可点并给出明确提示（R-08 回归）
    const runButton = page.getByRole('button', { name: '运行整条流水线' });
    await expect(runButton).toBeEnabled();
    await runButton.click();
    await expect(page.getByText('画布为空，请先添加工具块', { exact: true })).toBeVisible();

    // Act：加节点 → 清空画布（二次确认按钮文案为「清空」）
    await addTool(page, '阈值分割');
    await expect(page.getByText('画布为空', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '清空画布' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /^(清空|确定)$/ }).click();
    await expect(page.locator('.react-flow__node')).toHaveCount(0);
    await expect(page.getByText('画布为空', { exact: true })).toBeVisible();

    // Assert：清空后重新添加，刷新后节点仍在（R-10 回归）
    await addTool(page, '边缘检测');
    await page.waitForTimeout(500);
    await reloadPage(page);
    await expect(page.locator('.react-flow__node')).toHaveCount(1);
    await expect(page.locator('.react-flow__node').filter({ hasText: '边缘检测' })).toHaveCount(1);
  });

  test('UC-09 项目联动：A/B 画布隔离 → 切回恢复 → 删当前项目后画布清空', async ({ page }) => {
    // Arrange：创建两个项目
    await gotoHash(page, '#/projects');
    await createProject(page, '项目 A');
    await createProject(page, '项目 B');
    await gotoHash(page, '#/pipeline');
    await expect(projectPicker(page)).toContainText('项目 B');
    await switchProject(page, '项目 A');
    await addTool(page, '阈值分割');
    await page.waitForTimeout(500);

    // Act + Assert：切到 B 画布为空，切回 A 节点恢复
    await switchProject(page, '项目 B');
    await expect(page.locator('.react-flow__node')).toHaveCount(0);
    await expect(page.getByText('画布为空', { exact: true })).toBeVisible();
    await switchProject(page, '项目 A');
    await expect(page.locator('.react-flow__node')).toHaveCount(1);
    await expect(page.locator('.react-flow__node').filter({ hasText: '阈值分割' })).toHaveCount(1);

    // Act + Assert：删除当前项目 A → 画布清空并回到未选择项目引导
    await gotoHash(page, '#/projects');
    await page.getByRole('button', { name: '删除项目 项目 A' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: '删除' }).click();
    await expect(page.getByRole('heading', { name: '项目 A', exact: true })).toHaveCount(0);
    await gotoHash(page, '#/pipeline');
    await expect(page.locator('.react-flow__node')).toHaveCount(0);
    await expect(page.getByText('请先选择或创建项目', { exact: true })).toBeVisible();
  });

  test('UC-10 子图：新建子图 Tab → 内部搭建 → 返回主图 → 锚点展示 → 刷新保持', async ({ page }) => {
    // Arrange
    await gotoHash(page, '#/projects');
    await createProject(page, '子图项目');
    await openPipelineWithProject(page, '子图项目');

    // Act：通过工具面板「新建子图」入口创建（创建后自动进入子图 Tab）
    await page.getByTestId('palette-create-subgraph').click();

    // Assert：Tab 条出现「主图 / 子图 1」两页，当前处于「子图 1」层
    await expect(page.getByRole('tab', { name: '主图' })).toBeVisible();
    const subgraphTab = page.getByRole('tab', { name: '子图 1' });
    await expect(subgraphTab).toBeVisible();

    // Act：在子图内搭建两个节点并连线验证分层画布可用（节点落子图层）
    await addTool(page, '阈值分割');
    await addTool(page, '边缘检测');

    // Act：返回主图
    await page.getByRole('tab', { name: '主图' }).click();

    // Assert：主图上只有一个子图锚点卡片（含内部节点数），子图内部节点不可见
    await expect(page.locator('.react-flow__node')).toHaveCount(1);
    const anchor = page.locator('.react-flow__node').filter({ hasText: '子图 1' });
    await expect(anchor).toHaveCount(1);
    await expect(anchor).toContainText('2 个节点');
    await expect(page.locator('.react-flow__node').filter({ hasText: '阈值分割' })).toHaveCount(0);

    // Act：通过锚点卡片上的进入按钮回到子图（等价于点击 Tab）
    await anchor.getByTestId('subgraph-enter').click();
    await expect(page.locator('.react-flow__node').filter({ hasText: '阈值分割' })).toHaveCount(1);
    await expect(page.locator('.react-flow__node').filter({ hasText: '边缘检测' })).toHaveCount(1);

    // Assert：刷新后整图恢复（锚点在主图、Tab 条仍在；子图层随持久化一并恢复）
    await page.waitForTimeout(600);
    await reloadPage(page);
    await expect(projectPicker(page)).toContainText('子图项目');
    await expect(page.locator('.react-flow__node')).toHaveCount(1);
    await expect(page.locator('.react-flow__node').filter({ hasText: '2 个节点' })).toHaveCount(1);
    await expect(page.getByRole('tab', { name: '子图 1' })).toBeVisible();
    await page.getByRole('tab', { name: '子图 1' }).click();
    await expect(page.locator('.react-flow__node').filter({ hasText: '阈值分割' })).toHaveCount(1);
    await expect(page.locator('.react-flow__node').filter({ hasText: '边缘检测' })).toHaveCount(1);
  });

  test('UC-11 子图执行：子图内节点 → 主图锚点整线运行 → 子图内节点收到「完成」', async ({ page }) => {
    // Arrange：项目 + 图像（已选中）+ 一个含阈值节点的子图。
    // 运行入口在主图层（Toolbar 不分层）；断言展平后子图内节点状态被点亮。
    await gotoHash(page, '#/projects');
    await createProject(page, '子图运行项目');
    await gotoHash(page, '#/images');
    await uploadImage(page);
    await selectImageViaLightbox(page);
    await page.getByRole('link', { name: '工具流画布' }).click();
    await expect(projectPicker(page)).toContainText('子图运行项目');

    // Act：创建子图并进入，在子图内放一个阈值节点
    await page.getByTestId('palette-create-subgraph').click();
    await addTool(page, '阈值分割');

    // Act：回到主图，运行整线（展平后子图内节点应被执行）
    await page.getByRole('tab', { name: '主图' }).click();
    await expect(page.locator('.react-flow__node')).toHaveCount(1);
    await page.getByRole('button', { name: '运行整条流水线' }).click();

    // Assert：回到子图层验证内部节点收到「完成」（WASM 首载较慢，放宽超时）
    await page.getByRole('tab', { name: '子图 1' }).click();
    const inner = page.locator('.react-flow__node').filter({ hasText: '阈值分割' }).first();
    await expect(inner.getByText('完成', { exact: true })).toBeVisible({ timeout: 60_000 });
  });

  test('UC-12 子图 v1.5.1：锚点重命名 + 展开内联预览 + 两态刷新保持', async ({ page }) => {
    // —— Arrange：项目 + 含一个「阈值分割」节点的子图（参照 UC-10 的搭建路径）
    await gotoHash(page, '#/projects');
    await createProject(page, '子图元信息项目');
    await openPipelineWithProject(page, '子图元信息项目');
    await page.getByTestId('palette-create-subgraph').click();
    await expect(page.getByRole('tab', { name: '子图 1' })).toBeVisible();
    await addTool(page, '阈值分割');

    // —— Act ①：重命名——回主图，点锚点卡片上的重命名按钮
    await page.getByRole('tab', { name: '主图' }).click();
    const anchor = page.locator('.react-flow__node').filter({ hasText: '子图 1' });
    await expect(anchor).toHaveCount(1);
    await anchor.getByTestId('subgraph-rename').click();

    // Assert：受控 Dialog 出现，TextField 预填当前标题「子图 1」
    const renameDialog = page.getByTestId('subgraph-rename-dialog');
    await expect(renameDialog).toBeVisible();
    const nameField = renameDialog.getByLabel('子图名称');
    await expect(nameField).toHaveValue('子图 1');

    // Act ②：空名/纯空格不生效——清空后确定，标题仍为旧值
    await nameField.fill('   ');
    await renameDialog.getByRole('button', { name: '确定' }).click();
    await expect(renameDialog).toBeHidden();
    await expect(page.getByRole('tab', { name: '子图 1' })).toBeVisible();
    await expect(page.getByText('子图已重命名')).toHaveCount(0);

    // Act ③：输入新标题「检测子图」并确定（重开 Dialog 的预填应同步为旧标题）
    await anchor.getByTestId('subgraph-rename').click();
    await expect(page.getByTestId('subgraph-rename-dialog').getByLabel('子图名称')).toHaveValue('子图 1');
    await nameField.fill('检测子图');
    await renameDialog.getByRole('button', { name: '确定' }).click();

    // Assert：Dialog 关闭 + 成功 toast + Tab 条与锚点卡片均显示新标题
    await expect(renameDialog).toBeHidden();
    await expect(page.getByText('子图已重命名')).toBeVisible();
    await expect(page.getByRole('tab', { name: '检测子图' })).toBeVisible();
    await expect(page.locator('.react-flow__node').filter({ hasText: '检测子图' })).toHaveCount(1);

    // —— Act ④：展开内联预览——锚点卡片展开按钮，子节点摘要列出「阈值分割」
    const renamedAnchor = page.locator('.react-flow__node').filter({ hasText: '检测子图' });
    const expandBtn = renamedAnchor.getByTestId('subgraph-expand');
    await expect(expandBtn).toHaveAttribute('aria-expanded', 'false');
    await expandBtn.click();
    await expect(expandBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(renamedAnchor.getByText('阈值分割', { exact: true })).toBeVisible();

    // —— Assert ⑤：等待 300ms 落库防抖余量后刷新——重命名 + 展开态均保持
    await page.waitForTimeout(600);
    await reloadPage(page);
    await expect(projectPicker(page)).toContainText('子图元信息项目');
    const anchorAfterReload = page.locator('.react-flow__node').filter({ hasText: '检测子图' });
    await expect(anchorAfterReload).toHaveCount(1);
    await expect(page.getByRole('tab', { name: '检测子图' })).toBeVisible();
    await expect(page.getByRole('tab', { name: '子图 1' })).toHaveCount(0);
    await expect(anchorAfterReload.getByTestId('subgraph-expand')).toHaveAttribute('aria-expanded', 'true');
    await expect(anchorAfterReload.getByText('阈值分割', { exact: true })).toBeVisible();
  });
});
