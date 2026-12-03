/**
 * E2E 公共帮助函数与测试数据工厂。
 * 所有用例共享同一套「建项目 / 上传图 / 加工具块」动作，避免选择器散落在用例里。
 * 图片以代码内嵌的 32×32 PNG base64 生成 Buffer，不向仓库新增二进制文件。
 */
import { Buffer } from 'node:buffer';
import { expect, type Page } from '@playwright/test';

/** 应用地址：与 playwright.config.ts 的 use.baseURL 保持一致（含 Vite base 子路径）。 */
export const APP_BASE_URL = 'http://127.0.0.1:4173/vision-studio/';

/** 上传测试图的固定文件名（缩略图 alt 即该名称）。 */
export const TEST_IMAGE_NAME = 'e2e-sample.png';

/** 32×32 纯色 PNG（99 字节），由代码内嵌 base64 解码得到，无二进制入库。 */
const TEST_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR42mNQCXtGU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULAPgqgEzrYCnkAAAAAElFTkSuQmCC';

/** 测试图文件载荷：直接交给 input[type=file].setInputFiles。 */
export const TEST_IMAGE = {
  name: TEST_IMAGE_NAME,
  mimeType: 'image/png',
  buffer: Buffer.from(TEST_PNG_BASE64, 'base64'),
};

/**
 * 每次导航前注入：关闭 Chromium 原生文件选择器 API。
 * UploadZone 因此走 input[type=file] 降级路径，测试才能用 setInputFiles 注入内存中的 PNG。
 */
export async function disableNativePicker(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showOpenFilePicker', { value: undefined, configurable: true });
    Object.defineProperty(window, 'showDirectoryPicker', { value: undefined, configurable: true });
  });
}

/** 访问应用内的 Hash 路由（page.goto 会触发完整页面加载，便于验证深链场景）。 */
export async function gotoHash(page: Page, hash: string): Promise<void> {
  await page.goto(`${APP_BASE_URL}${hash}`);
}

/** 顶栏项目选择器的可交互 combobox（aria-label 挂在外层 div 上）。 */
export function projectPicker(page: Page) {
  return page.getByLabel('项目选择器').locator('[role="combobox"]');
}

/** 通过「新建项目」对话框创建项目，并等待卡片与顶栏选择器同步。 */
export async function createProject(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: '新建项目' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('项目名称').fill(name);
  await dialog.getByRole('button', { name: '创建' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(projectPicker(page)).toContainText(name);
}

/** 上传一张测试图，并等待缩略图网格出现。 */
export async function uploadImage(page: Page): Promise<void> {
  await page.getByRole('button', { name: '选择图像' }).click();
  // 降级路径在点击后动态创建隐藏 input，取最后一个即为本次上传入口
  await page.locator('input[type=file]').last().setInputFiles(TEST_IMAGE);
  await expect(page.getByRole('img', { name: TEST_IMAGE_NAME })).toBeVisible();
}

/** 点击缩略图打开灯箱后关闭，使图像进入「已选中」状态（运行流水线/标注依赖该状态）。 */
export async function selectImageViaLightbox(page: Page): Promise<void> {
  await page.getByRole('img', { name: TEST_IMAGE_NAME }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '关闭' }).click();
  await expect(dialog).toBeHidden();
}

/** 从左侧工具面板点击添加工具块，并等待画布节点数增加。 */
export async function addTool(page: Page, title: string): Promise<void> {
  const before = await page.locator('.react-flow__node').count();
  // 工具面板在 DOM 中先于画布，.first() 命中面板条目而非新增的节点卡片
  await page.getByText(title, { exact: true }).first().click();
  await expect(page.locator('.react-flow__node')).toHaveCount(before + 1);
  await expect(page.locator('.react-flow__node').filter({ hasText: title })).toHaveCount(1);
}

/** 通过顶栏项目选择器切换到指定项目。 */
export async function switchProject(page: Page, name: string): Promise<void> {
  const picker = projectPicker(page);
  await picker.click();
  await page.getByRole('option', { name, exact: true }).click();
  await expect(picker).toContainText(name);
}
