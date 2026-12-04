/**
 * E2E 公共帮助函数与测试数据工厂。
 * 所有用例共享同一套「建项目 / 上传图 / 加工具块」动作，避免选择器散落在用例里。
 * 图片以代码内嵌的 32×32 PNG base64 生成 Buffer，不向仓库新增二进制文件。
 */
import { Buffer } from 'node:buffer';
import { expect, type Page } from '@playwright/test';
import { E2E_PORT } from './e2ePort';

/** 应用地址：与 playwright.config.ts 的 webServer.url 保持一致（含 Vite base 子路径）。
 * 端口按 worktree 目录名自动派生（见 ./e2ePort），多 worktree 并行互不冲突，
 * 且整体高于本机 TCP 动态端口范围（1024~15000），不会被临时出站连接抢占。 */
export const APP_BASE_URL = `http://127.0.0.1:${E2E_PORT}/vision-studio/`;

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

/**
 * 本机（Windows）TCP 动态端口范围被配置为 1024~15000：整条 e2e 套件对同一
 * 目标端口产生数千个短连接后，TIME_WAIT 残留可能让新连接撞上相同四元组，
 * Chromium 报 net::ERR_ADDRESS_IN_USE（偶发，重试即恢复——新连接会换源端口）。
 * 此处对「导航动作」做最多 3 次短重试吸收该环境抖动；其余错误原样抛出。
 * 供 gotoHash 与 reloadPage 共用；navigate 是可替换动作（goto 或 reload）。
 */
async function navigateWithRetry(page: Page, navigate: () => Promise<void>): Promise<void> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await navigate();
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes('ERR_ADDRESS_IN_USE') && !message.includes('ERR_CONNECTION_REFUSED')) {
        throw error;
      }
      lastError = error;
      await page.waitForTimeout(300 * (attempt + 1));
    }
  }
  throw lastError;
}

/** 访问应用内的 Hash 路由（page.goto 会触发完整页面加载，便于验证深链场景）。 */
export async function gotoHash(page: Page, hash: string): Promise<void> {
  await navigateWithRetry(page, () => page.goto(`${APP_BASE_URL}${hash}`));
}

/** 页面刷新（同受 ERR_ADDRESS_IN_USE 抖动影响，与 gotoHash 共用重试）。 */
export async function reloadPage(page: Page): Promise<void> {
  await navigateWithRetry(page, () => page.reload());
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

/* ────────────────────────────────────────────────────────────────────────────
 * T-SRC-05 追加 helper（以下为新增；上方既有 helper 与冻结可访问名逐字未动）。
 * ──────────────────────────────────────────────────────────────────────────── */

/** 源列表行：侧栏导航同样是 MuiListItemButton，必须用源专属操作按钮区分。 */
export function sourceRows(page: Page) {
  return page.locator('.MuiListItemButton-root').filter({
    has: page.getByRole('button', { name: '重命名图像源' }),
  });
}

/** 通过「新建图像源」对话框创建命名源，并等待其出现在左侧列表。 */
export async function createSource(
  page: Page,
  name: string,
  kind: '文件夹' | '图集' = '文件夹',
): Promise<void> {
  await page.getByRole('button', { name: '新建图像源' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('图像源名称').fill(name);
  if (kind === '图集') {
    await dialog.getByRole('button', { name: '图集' }).click();
  }
  await dialog.getByRole('button', { name: '创建图像源' }).click();
  await expect(dialog).toBeHidden();
  await expect(sourceRows(page).filter({ hasText: name })).toHaveCount(1);
}

/** 重命名指定源；操作按钮按行限定，避免与其余源的按钮歧义。 */
export async function renameSource(page: Page, from: string, to: string): Promise<void> {
  await sourceRows(page)
    .filter({ hasText: from })
    .getByRole('button', { name: '重命名图像源' })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('图像源名称').fill(to);
  await dialog.getByRole('button', { name: '重命名图像源' }).click();
  await expect(dialog).toBeHidden();
  await expect(sourceRows(page).filter({ hasText: to })).toHaveCount(1);
}

/** 点击左侧源行切换当前源（选中态由 MUI 的 Mui-selected 类表达）。 */
export async function selectSource(page: Page, name: string): Promise<void> {
  const row = sourceRows(page).filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(row).toHaveClass(/Mui-selected/);
}

/**
 * 与冻结 helper selectImageViaLightbox 行为一致，但按指定文件名点选。
 * 冻结 helper 硬编码 e2e-sample.png，命名图片用例必须走本新增版本。
 */
export async function selectNamedImageViaLightbox(page: Page, fileName: string): Promise<void> {
  await page.getByRole('img', { name: fileName }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '关闭' }).click();
  await expect(dialog).toBeHidden();
}

/** 上传一张内存 32×32 PNG，但使用指定文件名（用于跨源/跨输入区分）。 */
export async function uploadNamedImage(page: Page, fileName: string): Promise<void> {
  await page.getByRole('button', { name: '选择图像' }).click();
  await page.locator('input[type=file]').last().setInputFiles({
    name: fileName,
    mimeType: 'image/png',
    buffer: TEST_IMAGE.buffer,
  });
  await expect(page.getByRole('img', { name: fileName })).toBeVisible();
}

/** IndexedDB 快照：供 E2E 侧断言迁移数据不丢、源归属正确、级联清理彻底。 */
export interface E2eDbSnapshot {
  version: number;
  projects: Array<{ id: string; name: string }>;
  sources: Array<{
    id: string;
    projectId: string;
    name: string;
    kind: string;
    isDefault: boolean;
    createdAt: string;
  }>;
  images: Array<{
    id: string;
    projectId: string;
    sourceId?: string;
    fileName: string;
    createdAt: string;
    width: number;
    height: number;
  }>;
  counts: { thumbs: number; annotations: number; models: number };
}

/** 读取当前 vision-studio 库的只读快照（不修改任何业务数据）。 */
export async function readDbSnapshot(page: Page): Promise<E2eDbSnapshot> {
  return page.evaluate(
    () =>
      new Promise<E2eDbSnapshot>((resolve, reject) => {
        const opening = indexedDB.open('vision-studio');
        opening.onerror = () => reject(opening.error ?? new Error('IndexedDB 打开失败'));
        opening.onsuccess = () => {
          const db = opening.result;
          const tx = db.transaction(
            ['projects', 'imageSources', 'images', 'thumbs', 'annotations', 'models'],
            'readonly',
          );
          const readAll = <T>(storeName: string): Promise<T[]> =>
            new Promise<T[]>((ok, fail) => {
              const req = tx.objectStore(storeName).getAll();
              req.onsuccess = () => ok(req.result as T[]);
              req.onerror = () => fail(req.error ?? new Error(`读取 ${storeName} 失败`));
            });
          void Promise.all([
            readAll<{ id: string; name: string }>('projects'),
            readAll<E2eDbSnapshot['sources'][number]>('imageSources'),
            readAll<E2eDbSnapshot['images'][number]>('images'),
            readAll<unknown>('thumbs'),
            readAll<unknown>('annotations'),
            readAll<unknown>('models'),
          ])
            .then(([projects, sources, images, thumbs, annotations, models]) => {
              resolve({
                version: db.version,
                projects,
                sources,
                images,
                counts: {
                  thumbs: thumbs.length,
                  annotations: annotations.length,
                  models: models.length,
                },
              });
            })
            .catch(reject)
            .finally(() => db.close());
        };
      }),
  );
}

/** 主线程收到的 EngineRequest（只记录 type 与 imageId，不触碰传递内容）。 */
export interface E2eEngineRequest {
  type: string;
  imageId?: string;
  requestId?: string;
}

/**
 * 被动监听 Worker.postMessage：仅在页面脚本之前包裹原型方法，原样转发参数，
 * 不替换 Worker、不伪造引擎结果。用于断言「引擎实参 imageId = 显式选择的图」。
 */
export async function recordEngineRequests(page: Page): Promise<void> {
  await page.addInitScript(() => {
    interface RecorderWindow {
      __e2eEngineRequests?: unknown[];
    }
    const w = window as unknown as RecorderWindow;
    w.__e2eEngineRequests = [];
    const original = Worker.prototype.postMessage as (this: Worker, ...args: unknown[]) => void;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]): void {
      w.__e2eEngineRequests?.push(args[0]);
      original.apply(this, args);
    };
  });
}

/** 读取本次会话内记录到的引擎请求（无请求时返回空数组）。 */
export async function readEngineRequests(page: Page): Promise<E2eEngineRequest[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __e2eEngineRequests?: unknown[] };
    return (w.__e2eEngineRequests ?? []).filter(
      (value): value is E2eEngineRequest =>
        typeof value === 'object' &&
        value !== null &&
        typeof (value as { type?: unknown }).type === 'string',
    );
  });
}

/** v1 老库预置参数：图片记录故意不含 sourceId，等待 v1→v2 upgrade 回填。 */
export interface SeedV1Options {
  projectId: string;
  projectName: string;
  images: Array<{ id: string; fileName: string; createdAt: string }>;
  pngBase64: string;
}

/**
 * 在应用脚本执行前预置 IndexedDB v1（库名 vision-studio + 五个 store），
 * 并写入 lastProjectId 让应用初始化后直接选中老项目。
 * sessionStorage 标记保证后续 reload 不重复播种，只触发幂等性验证。
 */
export async function seedV1Database(page: Page, options: SeedV1Options): Promise<void> {
  await page.addInitScript((seed: SeedV1Options) => {
    if (sessionStorage.getItem('e2e-v1-seeded') === '1') {
      return;
    }
    localStorage.setItem('vision-studio-last-project', seed.projectId);
    const opening = indexedDB.open('vision-studio', 1);
    /**
     * 关键：建 store 与播种写入必须在同一个 versionchange 事务内完成。
     * 若在 onsuccess 里另开 readwrite 事务，会与应用紧随其后的 open(v2) 升级抢跑，
     * 导致升级读到的 projects/images 为空（第 1 轮实测失败）。
     */
    opening.onupgradeneeded = () => {
      const db = opening.result;
      const tx = opening.transaction;
      if (tx === null) {
        return;
      }
      const projects = db.createObjectStore('projects', { keyPath: 'id' });
      projects.createIndex('updatedAt', 'updatedAt');
      const images = db.createObjectStore('images', { keyPath: 'id' });
      images.createIndex('projectId', 'projectId');
      images.createIndex('projectId_createdAt', ['projectId', 'createdAt']);
      db.createObjectStore('thumbs', { keyPath: 'id' });
      const models = db.createObjectStore('models', { keyPath: 'id' });
      models.createIndex('projectId', 'projectId');
      const annotations = db.createObjectStore('annotations', { keyPath: 'id' });
      annotations.createIndex('imageId', 'imageId');
      annotations.createIndex('projectId', 'projectId');

      const bytes = Uint8Array.from(atob(seed.pngBase64), (ch) => ch.charCodeAt(0));
      const blob = new Blob([bytes], { type: 'image/png' });
      tx.objectStore('projects').put({
        id: seed.projectId,
        name: seed.projectName,
        createdAt: '2020-01-01T00:00:00.000Z',
        updatedAt: '2020-01-02T00:00:00.000Z',
        graph: { nodes: [], edges: [] },
        labels: ['目标'],
        stats: {
          imageCount: seed.images.length,
          nodeCount: 0,
          annotationCount: 0,
          modelCount: 0,
        },
      });
      for (const item of seed.images) {
        // 故意不写 sourceId：模拟 v1 老记录，等待 upgrade 事务回填
        tx.objectStore('images').put({
          id: item.id,
          projectId: seed.projectId,
          fileName: item.fileName,
          width: 32,
          height: 32,
          sizeBytes: bytes.length,
          mimeType: 'image/png',
          createdAt: item.createdAt,
          thumbWidth: 32,
          thumbHeight: 32,
          blob,
        });
        tx.objectStore('thumbs').put({ id: item.id, blob });
      }
    };
    opening.onsuccess = () => {
      sessionStorage.setItem('e2e-v1-seeded', '1');
      // 立即释放 v1 连接，让应用发起的 open(v2) 升级事务尽快开始
      opening.result.close();
    };
  }, options);
}
