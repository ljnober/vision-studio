/**
 * T-SRC-05 DB v1→v4 迁移 E2E。
 *
 * 在应用脚本执行之前用 addInitScript 预置真实 IndexedDB v1（库名 vision-studio、
 * 五个 store、图片记录无 sourceId），随后应用首次打开 DB 即触发 upgrade 回填；
 * reload 再验一次幂等（不重复建默认源、不丢图、id/createdAt 不变）。
 *
 * 图片载荷复用 helpers 中的内存 32×32 PNG base64，不向仓库新增二进制文件。
 */
import { expect, test } from '@playwright/test';
import {
  TEST_IMAGE,
  addTool,
  disableNativePicker,
  gotoHash,
  projectPicker,
  readDbSnapshot,
  readEngineRequests,
  recordEngineRequests,
  reloadPage,
  seedV1Database,
  switchProject,
} from './helpers';

const LEGACY_PROJECT_ID = 'legacy-project-1';
const LEGACY_IMAGES = [
  { id: 'legacy-img-1', fileName: 'legacy-one.png', createdAt: '2020-01-01T00:00:00.000Z' },
  { id: 'legacy-img-2', fileName: 'legacy-two.png', createdAt: '2020-01-02T00:00:00.000Z' },
];

test.describe('vision-studio IndexedDB v1→v4 迁移（T-SRC-05）', () => {
  test.beforeEach(async ({ page }) => {
    await disableNativePicker(page);
    await recordEngineRequests(page);
    await seedV1Database(page, {
      projectId: LEGACY_PROJECT_ID,
      projectName: '老库项目',
      images: LEGACY_IMAGES,
      pngBase64: TEST_IMAGE.buffer.toString('base64'),
    });
  });

  test('迁移后图片不丢、id/createdAt 不变，默认源恰好一条且全部图片已回填', async ({ page }) => {
    // Act：首次导航触发 v1→v4 upgrade（播种脚本先于应用脚本执行）
    await gotoHash(page, '#/projects');
    await expect(page.getByRole('heading', { name: '老库项目', exact: true })).toBeVisible();
    // 老库项目可被列出并通过项目选择器正常进入工作上下文
    await switchProject(page, '老库项目');
    await expect(projectPicker(page)).toContainText('老库项目');

    // Assert：迁移后的库结构与数据（DB_VERSION 已由 v2 升至 v4，验收口径同步为 v4）
    const snapshot = await readDbSnapshot(page);
    expect(snapshot.version).toBe(4);
    expect(snapshot.projects.map((project) => project.id)).toEqual([LEGACY_PROJECT_ID]);
    expect(snapshot.images).toHaveLength(LEGACY_IMAGES.length);
    expect(snapshot.counts.thumbs).toBe(LEGACY_IMAGES.length);

    const defaults = snapshot.sources.filter((source) => source.isDefault);
    expect(defaults).toHaveLength(1);
    expect(snapshot.sources).toHaveLength(1);
    const defaultId = defaults[0].id;
    for (const legacy of LEGACY_IMAGES) {
      const image = snapshot.images.find((item) => item.id === legacy.id);
      expect(image, `历史图片 ${legacy.id} 必须保留`).toBeDefined();
      expect(image?.fileName).toBe(legacy.fileName);
      expect(image?.createdAt).toBe(legacy.createdAt);
      expect(image?.sourceId).toBe(defaultId);
    }

    // Act + Assert：reload 不重复建源、不改图片（幂等）
    await reloadPage(page);
    await expect(page.getByRole('heading', { name: '老库项目', exact: true })).toBeVisible();
    const afterReload = await readDbSnapshot(page);
    expect(afterReload.version).toBe(4);
    expect(afterReload.sources).toHaveLength(1);
    expect(afterReload.sources[0].id).toBe(defaultId);
    expect(afterReload.images.map((image) => image.id).sort()).toEqual(
      LEGACY_IMAGES.map((image) => image.id).sort(),
    );
    expect(afterReload.images.every((image) => image.sourceId === defaultId)).toBe(true);
  });

  test('迁移后老图片可列出并可作为运行输入跑完整条流水线', async ({ page }) => {
    await gotoHash(page, '#/images');
    // 迁移后的项目先经选择器进入（老库无 lastProjectId 偏好，属预期行为）
    await switchProject(page, '老库项目');
    await expect(page.getByRole('img', { name: 'legacy-one.png' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'legacy-two.png' })).toBeVisible();

    // 灯箱开合留下 selectedId（回退生命线）
    await page.getByRole('img', { name: 'legacy-one.png' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: '关闭' }).click();
    await expect(dialog).toBeHidden();

    // SPA 导航画布 + 添加节点 + 运行
    await page.getByRole('link', { name: '工具流画布' }).click();
    await addTool(page, '阈值分割');
    await page.getByRole('button', { name: '运行整条流水线' }).click();
    const node = page.locator('.react-flow__node').filter({ hasText: '阈值分割' }).first();
    await expect(node.getByText('完成', { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('结果预览', { exact: true })).toBeVisible();

    // 断言引擎实参是老图片之一（selectedId 指向 legacy-one.png）
    const requests = await readEngineRequests(page);
    const run = requests.filter((request) => request.type === 'runPipeline').pop();
    expect(run, '迁移后应能真实运行流水线').toBeDefined();
    expect(LEGACY_IMAGES.map((image) => image.id)).toContain(run?.imageId);
    expect(run?.imageId).toBe('legacy-img-1');
  });
});
