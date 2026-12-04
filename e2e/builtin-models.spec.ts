/**
 * 内置模型下载与跨会话缓存 E2E。
 *
 * 场景：新建项目 → 加「目标检测（ONNX）」节点 → 打开模型下拉 →
 * 看到内置模型与「未下载」标注 → 点击触发下载（网络用 route 拦截，
 * 返回与目录预期等长的字节，避免真实 3.4MB 下载导致用例不稳定）→
 * 下载完成后标注变「已下载」并自动绑定 → 刷新页面重新打开下拉，
 * 仍是「已下载」，证明 IndexedDB 缓存跨会话生效。
 *
 * 红线：不注入业务替身，仅拦截外部网络；UI/store/IndexedDB 全走真实实现。
 */
import { expect, test, type Page } from '@playwright/test';
import {
  addTool,
  createProject,
  disableNativePicker,
  gotoHash,
  projectPicker,
  reloadPage,
} from './helpers';

const PROJECT_NAME = '内置模型项目';
/** 与 builtinModels.ts 中 yolov8n-int8 的 sizeBytes 一致（体积校验 ±10%）。 */
const INT8_MODEL_BYTES = 3_598_301;

/** 打开目标检测节点的模型下拉（未绑定 / 已绑定两种显示态均可命中）。 */
async function openModelSelect(page: Page) {
  const combobox = page
    .getByRole('combobox')
    .filter({ hasText: /未绑定模型|YOLOv8n/ });
  await expect(combobox).toBeVisible();
  await combobox.click();
  return combobox;
}

test.describe('内置模型：自动下载、状态标注与跨会话缓存', () => {
  test.beforeEach(async ({ page }) => {
    await disableNativePicker(page);
  });

  test('内置模型下拉 → 下载 → 已下载标注 → 刷新后仍已下载', async ({ page }) => {
    const jsErrors: string[] = [];
    page.on('pageerror', (err) => jsErrors.push(err.message));

    // 拦截 HF resolve 请求：返回等长字节 + CORS 头，避免依赖外网
    await page.route('**/huggingface.co/**', async (route) => {
      await route.fulfill({
        status: 200,
        headers: {
          'content-type': 'application/octet-stream',
          'access-control-allow-origin': '*',
          'content-length': String(INT8_MODEL_BYTES),
        },
        body: Buffer.alloc(INT8_MODEL_BYTES, 7),
      });
    });

    // Arrange：项目 + 目标检测节点
    await gotoHash(page, '#/projects');
    await createProject(page, PROJECT_NAME);
    await gotoHash(page, '#/pipeline');
    await expect(projectPicker(page)).toContainText(PROJECT_NAME);
    await addTool(page, '目标检测（ONNX）');
    const node = page.locator('.react-flow__node').filter({ hasText: '目标检测' }).first();
    await node.click();

    // Act 1：打开模型下拉，断言内置区块与未下载标注
    await openModelSelect(page);
    await expect(page.getByText('内置模型（点击下载并绑定）', { exact: true })).toBeVisible();
    await expect(page.getByText('YOLOv8n-int8（检测·轻量）', { exact: true })).toBeVisible();
    await expect(page.getByText('未下载·点击下载', { exact: false }).first()).toBeVisible();

    // Act 2：点击内置模型触发下载（点 MenuItem 本身，避开内部文本重渲染）
    await page.getByRole('option', { name: /YOLOv8n-int8/ }).click();
    // 下载完成后弹出绑定成功提示，且参数面板首个类别输入框被自动填充（COCO-80 证据）
    await expect(page.getByText('内置模型已绑定，输入尺寸与类别已自动设置', { exact: true })).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByRole('textbox', { name: '类别 1', exact: true })).toHaveValue('person');
    await expect(page.getByRole('textbox', { name: '类别 80', exact: true })).toHaveValue('toothbrush');

    // Act 3：重新打开下拉，断言状态标注变为「已下载」
    await openModelSelect(page);
    await expect(page.getByText('已下载', { exact: true }).first()).toBeVisible();
    await page.keyboard.press('Escape');

    // Act 4：刷新页面（新会话），重新打开下拉，断言仍标注已下载（跨会话缓存）
    await reloadPage(page);
    await expect(projectPicker(page)).toContainText(PROJECT_NAME);
    await expect(page.locator('.react-flow__node').filter({ hasText: '目标检测' })).toHaveCount(1);
    await page.locator('.react-flow__node').filter({ hasText: '目标检测' }).first().click();
    await openModelSelect(page);
    await expect(page.getByText('已下载', { exact: true }).first()).toBeVisible();

    expect(jsErrors).toEqual([]);
  });
});
