/**
 * v1.4 引脚扩展 E2E：
 * - 自定义引脚可在参数面板添加、随图持久化、可删除；
 * - 图校验按引脚数据类型拒绝不兼容连线（数值口 → 图像口），同类型连线通过。
 */
import { expect, test, type Page } from '@playwright/test';
import type { PipelineGraph } from '../src/shared/types';
import { addTool, createProject, disableNativePicker, gotoHash, projectPicker, reloadPage } from './helpers';

/** 创建项目并进入画布页。 */
async function preparePipeline(page: Page, name: string): Promise<void> {
  await gotoHash(page, '#/projects');
  await createProject(page, name);
  await gotoHash(page, '#/pipeline');
  await expect(projectPicker(page)).toContainText(name);
}

test.describe('引脚扩展（v1.4）', () => {
  test.beforeEach(async ({ page }) => {
    await disableNativePicker(page);
  });

  test('自定义引脚：添加 → 显示在节点 → 刷新后保留 → 删除', async ({ page }) => {
    await preparePipeline(page, '引脚项目');
    await addTool(page, '阈值分割');
    const node = page.locator('.react-flow__node').filter({ hasText: '阈值分割' });
    await node.click();

    // 内建引脚：图像输入 + 输出；编辑器展示常见输出口标题
    await expect(node.locator('.react-flow__handle')).toHaveCount(2);
    await expect(page.getByText('工具自带引脚', { exact: true })).toBeVisible();

    await page.getByLabel('引脚名称').fill('测试数值口');
    await page.getByRole('button', { name: '添加引脚' }).click();

    const customHandle = node.locator('.react-flow__handle[data-handleid^="c_"]');
    await expect(customHandle).toHaveCount(1);
    await expect(node).toContainText('测试数值口');

    // 图结构有 300ms 防抖落库，等待落库完成后刷新
    await page.waitForTimeout(600);
    await reloadPage(page);
    await expect(node.locator('.react-flow__handle[data-handleid^="c_"]')).toHaveCount(1);
    await expect(node).toContainText('测试数值口');

    await node.click();
    await page.getByRole('button', { name: '删除引脚' }).click();
    await expect(node.locator('.react-flow__handle[data-handleid^="c_"]')).toHaveCount(0);
  });

  test('图校验：常见输出引脚的数据类型参与连线校验', async ({ page }) => {
    await gotoHash(page, '#/pipeline');

    const messages = await page.evaluate(async () => {
      const { validateGraph } = await import('/vision-studio/src/engine/topoSort.ts');
      const base: PipelineGraph = {
        nodes: [
          { id: 'a', kind: 'contour', position: { x: 0, y: 0 }, params: {} },
          { id: 'b', kind: 'threshold', position: { x: 0, y: 0 }, params: {} },
        ],
        edges: [],
      };
      const mismatch: PipelineGraph = {
        ...base,
        edges: [{ id: 'bad', source: 'a', sourcePort: 'count', target: 'b', targetPort: 'in' }],
      };
      const compatible: PipelineGraph = {
        ...base,
        edges: [{ id: 'good', source: 'a', sourcePort: 'out', target: 'b', targetPort: 'in' }],
      };
      return {
        mismatch: validateGraph(mismatch),
        compatible: validateGraph(compatible),
      };
    });

    // errPortMismatch 的面向用户文案是统一的，具体原因在 detail 中
    expect(messages.mismatch?.code).toBe('PORT_MISMATCH');
    expect(messages.mismatch?.detail).toContain('引脚类型不匹配');
    expect(messages.compatible).toBeNull();
  });
});
