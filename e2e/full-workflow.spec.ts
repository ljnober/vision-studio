/**
 * VisionStudio 完整用户使用流程 E2E（单浏览器会话贯通）。
 *
 * 与 usecases.spec.ts 的场景化用例不同，本文件用一条用例在**同一个 page / context** 内
 * 按用户实际操作顺序跑完全链路：
 *   新建项目 → 图像源上传并选中 → 画布加两个工具块并真实拖拽 Handle 连线
 *   → 标注工作台真实鼠标拖拽画矩形 → 回画布连跑两次整条流水线
 * 并在此流程中额外回归本轮 CSS Bug：画布上不得出现可见的 CSS 源码文本，
 * 明暗主题切换后 --vs-* 仍驱动画布底色（不是硬编码颜色）。
 *
 * 遵循红线：不注入 CSS、不使用 Worker 替身，全部走真实 DOM / 鼠标事件。
 */
import { expect, test, type Page } from '@playwright/test';
import {
  addTool,
  createProject,
  disableNativePicker,
  gotoHash,
  projectPicker,
  selectImageViaLightbox,
  uploadImage,
} from './helpers';

const PROJECT_NAME = '完整流程项目';

/** 等待指定节点的状态徽标文案（'待运行'/'运行中'/'完成'）。 */
function nodeStatus(node: ReturnType<Page['locator']>) {
  return node.locator('.MuiChip-label').first();
}

test.describe('VisionStudio 完整使用流程（单会话贯通）', () => {
  test.beforeEach(async ({ page }) => {
    await disableNativePicker(page);
  });

  test('full-workflow: 建项→传图→画布连线→标注→连跑两次→CSS 不可见+主题变量', async ({ page }) => {
    // 任何 JS 运行期错误都收集起来，末尾断言为空（页面无 JS 错误）
    const jsErrors: string[] = [];
    page.on('pageerror', (err) => jsErrors.push(err.message));

    // ── ① 新建项目 ───────────────────────────────────────────────
    await gotoHash(page, '#/projects');
    await createProject(page, PROJECT_NAME);
    // 证据：项目卡片标题与顶栏选择器都显示项目名
    await expect(page.getByRole('heading', { name: PROJECT_NAME, exact: true })).toBeVisible();
    await expect(projectPicker(page)).toContainText(PROJECT_NAME);

    // ── ② 进入图像源页上传并选中图像 ────────────────────────────
    await page.getByRole('link', { name: '图像源' }).click();
    await uploadImage(page);
    await selectImageViaLightbox(page);
    // 证据：缩略图可见（selectedId 由灯箱开合写入，供后续运行流水线使用）
    await expect(page.getByRole('img', { name: 'e2e-sample.png' })).toBeVisible();

    // ── ③ 进入工具流画布，加两个工具块并真实拖拽 Handle 连线 ────
    // 用 SPA 链接跳转（非整页 reload），保留 imageStore.selectedId
    await page.getByRole('link', { name: '工具流画布' }).click();
    await expect(projectPicker(page)).toContainText(PROJECT_NAME);
    await addTool(page, '阈值分割');
    await addTool(page, '边缘检测');
    await expect(page.locator('.react-flow__node')).toHaveCount(2);
    const sourceNode = page.locator('.react-flow__node').filter({ hasText: '阈值分割' }).first();
    const targetNode = page.locator('.react-flow__node').filter({ hasText: '边缘检测' }).first();
    await expect(sourceNode).toBeVisible();
    await expect(targetNode).toBeVisible();
    const sourceHandle = sourceNode.locator('.react-flow__handle-right').first();
    const targetHandle = targetNode.locator('.react-flow__handle-left').first();
    await expect(sourceHandle).toBeVisible();
    await expect(targetHandle).toBeVisible();
    await sourceHandle.dragTo(targetHandle);
    // 证据：一条边形成，且边路径为 React Flow 真实渲染的 SVG（含合法 d 路径）。
    // 注意：SVG <path> 为纯描边、无填充区域，Playwright 视其为 hidden，
    // 故不用 toBeVisible()，改断言路径 d 属性存在且为合法曲线。
    await expect(page.locator('.react-flow__edge')).toHaveCount(1);
    const edgePath = page.locator('.react-flow__edge-path').first();
    await expect(edgePath).toHaveCount(1);
    await expect(edgePath).toHaveAttribute('d', /^M[\d.,\s-]+C/);

    // ── ④ 本轮 CSS Bug 回归：CSS 源码不可见 + 主题变量仍生效 ─────
    const flowTheme = page.locator('.vs-flow-theme');
    await expect(flowTheme).toBeVisible();

    // 4a) 容器渲染文本（innerText 只含可见文本）不得含 CSS 源码片段
    const visibleText = await flowTheme.innerText();
    expect(visibleText).not.toContain('vs-flow-theme');
    expect(visibleText).not.toContain('react-flow__edge-path');
    expect(visibleText).not.toContain('--vs-canvas-bg');
    // 4b) 含 .vs-flow-theme 规则的 <style> 标签必须是 display:none（不渲染为可见文本）
    const styleInfo = await page.evaluate(() => {
      const styles = Array.from(document.querySelectorAll('style')).filter((s) =>
        (s.textContent ?? '').includes('.vs-flow-theme'),
      );
      return styles.map((s) => ({
        display: getComputedStyle(s).display,
        css: s.textContent ?? '',
      }));
    });
    expect(styleInfo.length).toBeGreaterThan(0);
    for (const info of styleInfo) {
      expect(info.display).toBe('none');
    }
    // 4c) Emotion 会把规则压缩/分散到多个 <style>，合并后再断言 CSS 源码内容：
    //     使用 var(--vs-*) 而非硬编码颜色，且包含画布边样式规则。
    const combinedCss = styleInfo.map((i) => i.css).join('\n');
    expect(combinedCss).toContain('var(--vs-canvas-bg)');
    expect(combinedCss).toContain('.vs-flow-theme .react-flow__edge-path');

    // 4d) 明暗主题切换：画布底色应随 --vs-canvas-bg 变量变化（不是硬编码）
    const readThemeState = () =>
      page.evaluate(() => {
        const root = document.documentElement;
        const el = document.querySelector('.vs-flow-theme') as HTMLElement | null;
        return {
          mode: root.dataset.vsTheme,
          cssVar: getComputedStyle(root).getPropertyValue('--vs-canvas-bg').trim(),
          bg: el ? getComputedStyle(el).backgroundColor : '',
        };
      });
    const light = await readThemeState();
    expect(light.mode).toBe('light');
    expect(light.bg).toBe('rgb(244, 246, 249)'); // #f4f6f9
    await page.getByRole('button', { name: '切换到深色模式' }).click();
    await expect.poll(async () => (await readThemeState()).mode).toBe('dark');
    const dark = await readThemeState();
    expect(dark.bg).toBe('rgb(13, 16, 23)'); // #0d1017
    expect(dark.bg).not.toBe(light.bg);
    // 切回浅色，确认双主题来回切换均生效
    await page.getByRole('button', { name: '切换到浅色模式' }).click();
    await expect.poll(async () => (await readThemeState()).mode).toBe('light');
    expect((await readThemeState()).bg).toBe(light.bg);

    // ── ⑤ 标注工作台：真实鼠标拖拽绘制矩形 ──────────────────────
    await page.getByRole('link', { name: '标注工作台' }).click();
    await expect(page.getByText('1 / 1', { exact: true })).toBeVisible();
    await page.getByText('矩形标注', { exact: true }).click();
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
    // 证据：真实拖拽后出现一条标注条目
    const items = page.locator('[data-testid^="annotation-item-"]');
    await expect(items).toHaveCount(1);

    // ── ⑥ 回画布，连续运行整条流水线两次 ─────────────────────────
    await page.getByRole('link', { name: '工具流画布' }).click();
    await expect(projectPicker(page)).toContainText(PROJECT_NAME);
    await expect(page.locator('.react-flow__node')).toHaveCount(2);
    await expect(page.locator('.react-flow__edge')).toHaveCount(1);

    const runButton = page.getByRole('button', { name: '运行整条流水线' });
    const strip = page.getByText('结果预览', { exact: true });

    // —— 第一次运行 ——
    await runButton.click();
    await expect(nodeStatus(sourceNode).filter({ hasText: '完成' })).toBeVisible({
      timeout: 60_000,
    });
    await expect(nodeStatus(targetNode).filter({ hasText: '完成' })).toBeVisible({
      timeout: 60_000,
    });
    await expect(strip).toBeVisible();
    await expect(page.getByRole('img', { name: '阈值分割', exact: true })).toBeVisible();
    await expect(page.getByRole('img', { name: '边缘检测', exact: true })).toBeVisible();

    // —— 第二次运行：确认不是只跑第一次 ——
    // 小图上单次运行仅 1~2ms，节点「运行中」态可能被 React 批处理而看不到；
    // 且两次运行间节点都停在「完成」。因此改用每次运行都会重新发出的
    // 「工具流运行中…」/「工具流运行完成」提示作为启动/结束的可靠信号。
    // 先等第一次的提示消退，避免把旧提示误判成第二次运行的证据。
    await expect(page.getByText('工具流运行中…', { exact: true })).toHaveCount(0, {
      timeout: 8_000,
    });
    await expect(page.getByText('工具流运行完成', { exact: true })).toHaveCount(0, {
      timeout: 8_000,
    });

    // 先挂 MutationObserver 再点击，捕获第二次运行启动提示的出现（纯观察 DOM，
    // 不注入 CSS / Worker 替身）。
    const runStarted = page.evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          const state: {
            observer?: MutationObserver;
            timer?: ReturnType<typeof setTimeout>;
          } = {};
          let settled = false;
          const finish = (value: boolean) => {
            if (settled) {
              return;
            }
            settled = true;
            state.observer?.disconnect();
            if (state.timer !== undefined) {
              clearTimeout(state.timer);
            }
            resolve(value);
          };
          const check = () => {
            if (document.body.textContent?.includes('工具流运行中')) {
              finish(true);
            }
          };
          state.observer = new MutationObserver(check);
          state.observer.observe(document.body, {
            subtree: true,
            childList: true,
            characterData: true,
          });
          state.timer = setTimeout(() => finish(false), 15_000);
          check();
        }),
    );
    await runButton.click();
    expect(await runStarted, '第二次运行应重新发出「工具流运行中…」提示').toBe(true);

    // 证据：第二次运行重新发出「工具流运行完成」，证明不是只跑第一次
    await expect(page.getByText('工具流运行完成', { exact: true })).toBeVisible({
      timeout: 60_000,
    });
    await expect(nodeStatus(sourceNode).filter({ hasText: '完成' })).toBeVisible();
    await expect(nodeStatus(targetNode).filter({ hasText: '完成' })).toBeVisible();
    await expect(strip).toBeVisible();
    await expect(page.getByRole('img', { name: '阈值分割', exact: true })).toBeVisible();
    await expect(page.getByRole('img', { name: '边缘检测', exact: true })).toBeVisible();

    // 收尾：页面无 JS 错误；画布仍无可见 CSS 源码文本
    expect(jsErrors, `页面出现 JS 错误：${jsErrors.join(' | ')}`).toEqual([]);
    const finalText = await page.locator('.vs-flow-theme').innerText();
    expect(finalText).not.toContain('vs-flow-theme');
    expect(finalText).not.toContain('--vs-canvas-bg');
  });
});
