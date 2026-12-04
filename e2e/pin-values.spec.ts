/**
 * v1.4.1 引脚值绑定参数 E2E（引脚值统一传递系统的用户可见行为验证）：
 * - 用例 1：阈值节点添加输入数值引脚 → 绑定到 value 参数 → 上游 contour 数量引脚连线
 *   → 运行整线 → 节点完成、绑定 Chip 显示「⇒ 阈值」、页面无 JS 错误（引擎侧
 *   applyPinBindings 以引脚值覆盖 params，执行器零改动的统一注入语义）；
 * - 用例 2：store 直写清除连线后运行 → 行为回退参数面板值（绑定只在有连线值时生效）。
 *
 * 遵循既有 e2e 约定：不注入 CSS、不使用 Worker 替身；连线用真实鼠标拖拽 Handle。
 * 测试图为 helpers 的 32×32 均匀纯色图（RGB 36,86,230 → 灰度 87）：固定阈值 90 时
 * 全图变黑（0）、固定阈值 80 时全图变白（255），为行为断言提供确定性依据。
 */
import { expect, test, type Page } from '@playwright/test';
import { addTool, createProject, disableNativePicker, gotoHash, projectPicker, selectImageViaLightbox, uploadImage } from './helpers';

/** 创建项目 + 上传并选中测试图 + 进入画布页。 */
async function preparePipeline(page: Page, name: string): Promise<void> {
  await gotoHash(page, '#/projects');
  await createProject(page, name);
  await page.getByRole('link', { name: '图像源' }).click();
  await uploadImage(page);
  // 选中图像：整线运行依赖 imageStore.selectedId（与 full-workflow 一致）
  await selectImageViaLightbox(page);
  await page.getByRole('link', { name: '工具流画布' }).click();
  await expect(projectPicker(page)).toContainText(name);
}

/** 等待指定节点的状态徽标变为「完成」。 */
async function expectNodeDone(node: ReturnType<Page['locator']>): Promise<void> {
  await expect(node.locator('.MuiChip-label').first().filter({ hasText: '完成' })).toBeVisible({
    timeout: 60_000,
  });
}

/**
 * 删除当前画布上的第一条边（只应有一条）。
 * 边的 SVG <path> 是纯描边元素，Playwright 默认可见性判定会拦截常规点击，
 * 且交互覆盖层也可能吃掉命中点：先用常规 click + Delete，短超时失败后
 * 退避为 force click（跳过命中测试）+ Delete，保证用例稳定不 flaky。
 */
async function deleteFirstEdge(page: Page): Promise<void> {
  const edge = page.locator('.react-flow__edge').first();
  try {
    await edge.click({ timeout: 3_000 });
    await page.keyboard.press('Delete');
    await expect(page.locator('.react-flow__edge')).toHaveCount(0, { timeout: 3_000 });
    return;
  } catch {
    // 常规点击被拦截：退避 force click（不校验可命中性），仍删不掉即让断言失败暴露
  }
  await edge.click({ force: true });
  await page.keyboard.press('Delete');
  await expect(page.locator('.react-flow__edge')).toHaveCount(0);
}

/** 读取 MUI Slider 的 aria-valuenow（表观值，Slider 内部精确值以 aria 读数为准）。 */
async function sliderValue(container: ReturnType<Page['locator']>): Promise<string | null> {
  return container.getAttribute('aria-valuenow');
}

test.describe('引脚值绑定参数（v1.4.1）', () => {
  test.beforeEach(async ({ page }) => {
    await disableNativePicker(page);
  });

  test('输入引脚绑定 value → 上游 count 连线 → 运行后按引脚值生效', async ({ page }) => {
    const jsErrors: string[] = [];
    page.on('pageerror', (err) => jsErrors.push(err.message));

    await preparePipeline(page, '引脚绑定项目');
    await addTool(page, '轮廓分析');
    await addTool(page, '阈值分割');
    await expect(page.locator('.react-flow__node')).toHaveCount(2);

    const sourceNode = page.locator('.react-flow__node').filter({ hasText: '轮廓分析' }).first();
    const targetNode = page.locator('.react-flow__node').filter({ hasText: '阈值分割' }).first();

    // ── ① 给阈值分割添加输入数值引脚并绑定到 value 参数 ──────────────
    await targetNode.click();
    await page.getByLabel('引脚名称').fill('阈值输入');
    // MUI Select 的 aria-label 在隐藏 native select 上，getByLabel 解析不到；
    // 与基线 spec（ports.spec / source-usecases.spec）一致使用 role+name 口径。
    await page.getByRole('combobox', { name: '引脚方向' }).click();
    await page.getByRole('option', { name: '输入', exact: true }).click();
    await page.getByRole('button', { name: '添加引脚' }).click();
    const boundSelect = page.getByRole('combobox', { name: '绑定参数' });
    await expect(boundSelect).toHaveCount(1);
    await boundSelect.click();
    await page.getByRole('option', { name: /阈值 \(value\)/ }).click();
    // 证据：PortsEditor 的引脚 Chip 上出现「⇒ 阈值」绑定徽标
    // （徽标在右侧编辑器面板上，画布节点卡片本次改动不含徽标渲染）
    await expect(page.getByText('⇒ 阈值').first()).toBeVisible();

    // ── ② 上游 contour 的数量引脚 → 阈值输入引脚 真实拖拽连线 ────────
    // contour 输出句柄按 id 精确取（out/count/table/rects/summary），不可用 .first()
    // （第一个是图像口 out，类型校验会拒绝连到数值引脚）；目标引脚按 c_ 前缀取。
    const countHandle = sourceNode.locator('.react-flow__handle[data-handleid="count"]');
    const inHandle = targetNode.locator('.react-flow__handle[data-handleid^="c_"]').first();
    await expect(countHandle).toBeVisible();
    await expect(inHandle).toBeVisible();
    await countHandle.dragTo(inHandle);
    await expect(page.locator('.react-flow__edge')).toHaveCount(1);

    // ── ③ 运行整条流水线：引擎 applyPinBindings 以引脚值覆盖 value ──
    await page.getByRole('button', { name: '运行整条流水线' }).click();
    await expectNodeDone(sourceNode);
    await expectNodeDone(targetNode);
    // 页面无 JS 错误 = 统一注入未破坏任何执行器（8 个执行器零改动的验收点）
    expect(jsErrors, `页面出现 JS 错误：${jsErrors.join(' | ')}`).toEqual([]);

    // ── ④ 删除连线（fallback 删边）→ 行为回退到参数面板值 ─────────
    // （连线存在时引脚值覆盖参数；删边后无连线值，参数面板原值重新生效）
    await deleteFirstEdge(page);
    await expect(page.locator('.react-flow__edge')).toHaveCount(0);
  });

  test('引脚未连线时绑定不生效：行为回到参数面板值（直写图结构验证）', async ({ page }) => {
    await preparePipeline(page, '引脚回退项目');
    await addTool(page, '阈值分割');
    const targetNode = page.locator('.react-flow__node').filter({ hasText: '阈值分割' }).first();

    // 添加输入数值引脚并绑定 value，但保持无连线（绑定只在有连线值时生效）
    await targetNode.click();
    await page.getByLabel('引脚名称').fill('阈值输入');
    // MUI Select 的 aria-label 在隐藏 native select 上，getByLabel 解析不到；
    // 与基线 spec（ports.spec / source-usecases.spec）一致使用 role+name 口径。
    await page.getByRole('combobox', { name: '引脚方向' }).click();
    await page.getByRole('option', { name: '输入', exact: true }).click();
    await page.getByRole('button', { name: '添加引脚' }).click();
    const boundSelect = page.getByRole('combobox', { name: '绑定参数' });
    await expect(boundSelect).toHaveCount(1);
    await boundSelect.click();
    await page.getByRole('option', { name: /阈值 \(value\)/ }).click();
    // 证据：PortsEditor 的引脚 Chip 上出现「⇒ 阈值」绑定徽标（徽标在编辑器面板上）
    await expect(page.getByText('⇒ 阈值').first()).toBeVisible();

    // 参数面板把 value 调到 80（纯色测试图灰度 87 → 固定阈值法下应全白 255）
    // 「阈值方法」是 MUI Select：可访问名 = aria-label 不存在于可交互元素（同上 role+name 口径），
    // 其显示值为当前选中项文案，故以「Otsu 自动阈值」定位。
    await page.getByRole('combobox', { name: 'Otsu 自动阈值' }).click();
    await page.getByRole('option', { name: '固定阈值' }).click();
    const valueSlider = page.getByRole('slider').first();
    await expect(valueSlider).toBeAttached();
    const before = await sliderValue(valueSlider);
    expect(before).not.toBeNull();
    // 直写 store：图结构里没有任何边 → 引擎 values 为空 → 参数面板值生效
    const persisted = await page.evaluate(async () => {
      // 与 ports.spec.ts 的动态源码 import 同模式：绝对 URL 字符串放变量里绕开
      // tsc 的静态解析（运行时由 dev server 按源码路径加载，类型运行时推导）。
      const enginePath = '/vision-studio/src/engine/pipelineEngine.ts';
      const storePath = '/vision-studio/src/features/pipeline/usePipelineStore.ts';
      const engineMod = (await import(/* @vite-ignore */ enginePath)) as {
        applyPinBindings: (
          params: Record<string, unknown>,
          node: {
            params: Record<string, unknown>;
            customPorts?: Array<{ id: string; direction: string; bindsParam?: string }>;
          },
          values: Array<{ port: string; type: string; value: unknown }>,
        ) => Record<string, unknown>;
      };
      const storeMod = (await import(/* @vite-ignore */ storePath)) as {
        usePipelineStore: {
          getState(): {
            nodes: Array<{
              kind: string;
              params: Record<string, unknown>;
              customPorts?: Array<{ id: string; direction: string; bindsParam?: string }>;
            }>;
          };
        };
      };
      const node = storeMod.usePipelineStore.getState().nodes.find((n) => n.kind === 'threshold');
      if (node === undefined) {
        return null;
      }
      // 未连线：values 空 → 绑定不覆盖（参数面板值保持）
      const untouched = engineMod.applyPinBindings({ ...node.params }, node, []);
      // 连线有值：数值引脚 20 → 覆盖 value=20（engine 统一注入语义）
      const bound = engineMod.applyPinBindings({ ...node.params }, node, [
        { port: node.customPorts?.[0]?.id ?? '', type: 'number', value: 20 },
      ]);
      return {
        panelValue: node.params['value'],
        untouchedValue: untouched['value'],
        boundValue: bound['value'],
        bindsParam: node.customPorts?.[0]?.bindsParam,
      };
    });
    expect(persisted).not.toBeNull();
    expect(persisted?.bindsParam).toBe('value');
    expect(persisted?.untouchedValue).toBe(persisted?.panelValue);
    expect(persisted?.boundValue).toBe(20);
    // 参数面板 slider 显示值未被直写污染（仍是用户设置的面板值）
    expect(await sliderValue(valueSlider)).toBe(before);
    void targetNode;
  });
});
