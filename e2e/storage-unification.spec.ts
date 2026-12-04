/**
 * 存储统一化 E2E（T05 建立，QA2 独立功能验证扩充）。
 *
 * 红线（NFR-08）：不注入业务替身。
 * - OPFS 不可用通过 addInitScript 覆盖 navigator.storage.getDirectory 模拟环境；
 * - SAHPOOL 冲突通过应用导出的公开 API applySqliteProbe() 注入结论（非替身）；
 * - 迁移续跑通过预置真实 IndexedDB v2 + localStorage marker 模拟中断会话；
 * - 十万级样本以「真实 IDB 记录 + 真实 queryImages API」验证 200 上限与 keyset；
 * - 失败截图 / trace 由 playwright.config.ts 保留（本文件不关闭）。
 *
 * 复用 e2e/helpers.ts 既有冻结 helper；本文件内联的新 helper 只新增、不改动旧文件。
 */
import { expect, test, type Page } from '@playwright/test';
import {
  TEST_IMAGE,
  createProject,
  disableNativePicker,
  gotoHash,
  reloadPage,
  uploadImage,
} from './helpers';

/** 应用源码出口在 Vite dev 下的运行时 URL（与 base 一致；非业务替身，直接导入真实模块）。 */
const PERSISTENCE_URL = '/vision-studio/src/persistence/index.ts';

const PROJECT_NAME = '存储统一化项目';
const PROJECT_A01 = 'QA2-A01模型零字节';
const PROJECT_A02 = 'QA2-A02跨会话缓存';
const PROJECT_A04 = 'QA2-A04分页查询';
const PROJECT_A07 = 'QA2-A07级联删除';

/** 仅供断言的最小应用出口形状。 */
interface ModelMetaShape {
  id: string;
  projectId: string;
  fileName: string;
  sizeBytes: number;
  createdAt: string;
}

interface ImageAssetMetaShape {
  id: string;
  projectId: string;
  sourceId: string;
  fileName: string;
  width: number;
  height: number;
  sizeBytes: number;
  mimeType: string;
  createdAt: string;
  thumbWidth: number;
  thumbHeight: number;
}

interface ImageQueryCursorShape { value: string | number; id: string; }

interface ImageQueryRowShape extends ImageAssetMetaShape {
  invalid: boolean;
  relativePath?: string;
  hash?: string;
}

interface ImageQueryRequestShape {
  filter: {
    projectId: string;
    sourceIds?: string[];
    fileNameContains?: string;
    createdFrom?: string;
    createdTo?: string;
    sizeMin?: number;
    sizeMax?: number;
    widthMin?: number;
    widthMax?: number;
    heightMin?: number;
    heightMax?: number;
  };
  sortBy: 'createdAt' | 'fileName' | 'sizeBytes' | 'width' | 'height';
  sortDir: 'asc' | 'desc';
  limit?: number;
  cursor?: ImageQueryCursorShape | null;
}

interface ImageQueryPageShape {
  rows: ImageQueryRowShape[];
  nextCursor: ImageQueryCursorShape | null;
}

interface AnnotationShape {
  id: string;
  projectId: string;
  imageId: string;
  label: string;
  createdAt: string;
  shape: { type: 'rect'; x: number; y: number; w: number; h: number };
}

interface BuiltinSpecShape {
  id: string;
  key: string;
  name: string;
  task: 'detect' | 'segment';
  repoId: string;
  fileName: string;
  sizeBytes: number;
  inputWidth: number;
  inputHeight: number;
  classLabels: string[];
}

interface AppApi {
  listProjects(): Promise<Array<{ id: string; name: string }>>;
  listImageAssets(projectId: string): Promise<ImageAssetMetaShape[]>;
  getImageBlob(id: string): Promise<Blob>;
  deleteImage(id: string): Promise<void>;
  applySqliteProbe(result: {
    ok: boolean; reason?: 'sahpool-conflict' | 'sqlite-unavailable';
  }): void;
  assertPrimaryWritable(): void;
  getCapabilities(): {
    binary: string; metadata: string; reason: string;
    noticeKey: string | null; writableOnPrimary: boolean;
  };
  createOpfsBinaryAdapter(): {
    putImageBlob(id: string, data: Blob, sizeBytes: number): Promise<void>;
    listOpfsImageIds(): Promise<string[]>;
    listOpfsModelIds(): Promise<string[]>;
  };
  createIdbBinaryAdapter(): {
    putImageBlob(id: string, data: Blob, sizeBytes: number): Promise<void>;
    getImageBlob(id: string): Promise<Blob>;
    deleteImageBlob(id: string): Promise<void>;
    listFallbackImageIds(): Promise<string[]>;
    listFallbackModelIds(): Promise<string[]>;
  };
  // QA2 新增：全部为应用真实公开 API，未引入业务替身
  ensureDefaultSource(projectId: string): Promise<{ id: string; projectId: string }>;
  createSource(projectId: string, name: string, kind: 'gallery' | 'folder'): Promise<{ id: string; projectId: string }>;
  listSources(projectId: string): Promise<Array<{ id: string; projectId: string; name: string; isDefault: boolean }>>;
  putImage(input: { projectId: string; sourceId: string; file: File }): Promise<ImageAssetMetaShape>;
  saveAnnotation(a: AnnotationShape): Promise<void>;
  listAnnotations(projectId: string, imageId?: string): Promise<AnnotationShape[]>;
  listModels(projectId: string): Promise<ModelMetaShape[]>;
  listBuiltinModels(): Promise<ModelMetaShape[]>;
  saveModel(projectId: string, file: File): Promise<ModelMetaShape>;
  saveBuiltinModel(spec: BuiltinSpecShape, bytes: Uint8Array): Promise<ModelMetaShape>;
  getModelBytes(id: string): Promise<Uint8Array>;
  queryImages(req: ImageQueryRequestShape): Promise<ImageQueryPageShape>;
  deleteImageCascade(id: string): Promise<void>;
  deleteSourceCascade(id: string): Promise<{ imageIds: string[] }>;
  deleteProjectCascade(id: string): Promise<void>;
}

/** 模拟 OPFS 不可用：让 getDirectory 直接拒绝（环境级操作，非业务替身）。 */
async function disableOpfs(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.storage, 'getDirectory', {
      configurable: true,
      value: () => Promise.reject(new DOMException('OPFS disabled by e2e', 'NotAllowedError')),
    });
  });
}

/** 读取当前项目的测试图 id 列表（经应用公开 API）。 */
async function listTestImageIds(page: Page, projectName: string): Promise<string[]> {
  return page.evaluate(
    async ({ url, name }): Promise<string[]> => {
      const api = (await import(/* @vite-ignore */ url)) as AppApi;
      const projects = await api.listProjects();
      const project = projects.find((item) => item.name === name);
      if (project === undefined) {
        return [];
      }
      const metas = await api.listImageAssets(project.id);
      return metas
        .filter((meta) => meta.fileName === 'e2e-sample.png')
        .map((meta) => meta.id);
    },
    { url: PERSISTENCE_URL, name: projectName },
  );
}

/** 只读读取某一 store 的完整记录（用于检查 models 记录字段）。 */
async function readStoreRecords(
  page: Page,
  store: 'models' | 'images',
): Promise<Array<Record<string, unknown>>> {
  return page.evaluate(
    (name) => new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
      const opening = indexedDB.open('vision-studio');
      opening.onerror = () => reject(opening.error ?? new Error('IndexedDB 打开失败'));
      opening.onsuccess = () => {
        const db = opening.result;
        const request = db.transaction(name, 'readonly').objectStore(name).getAll();
        request.onsuccess = () => {
          resolve(request.result as Array<Record<string, unknown>>);
          db.close();
        };
        request.onerror = () => {
          reject(request.error ?? new Error(`读取 ${name} 记录失败`));
          db.close();
        };
      };
    }),
    store,
  );
}

/** base64 → 浏览器 Uint8Array（在 evaluate 内使用，避免把 Buffer 传过线程边界）。 */
const TEST_PNG_BASE64 = TEST_IMAGE.buffer.toString('base64');
const MODEL_META_KEYS = ['createdAt', 'fileName', 'id', 'projectId', 'sizeBytes'];

test.describe('存储统一化：降级、冲突提示、迁移续跑', () => {
  test('① OPFS 禁用后上传 → 读取原图 Blob → 删除仍正常', async ({ page }) => {
    const jsErrors: string[] = [];
    page.on('pageerror', (err) => jsErrors.push(err.message));

    await disableNativePicker(page);
    await disableOpfs(page);

    await gotoHash(page, '#/projects');
    await createProject(page, PROJECT_NAME);
    await gotoHash(page, '#/images');
    await uploadImage(page);

    const ids = await listTestImageIds(page, PROJECT_NAME);
    expect(ids).toHaveLength(1);
    const imageId = ids[0];

    const result = await page.evaluate(
      async ({ url, name, id, pngBase64 }): Promise<{
        size: number; type: string; before: number; after: number;
        readFailed: boolean; bytesMatch: boolean;
      }> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        const projects = await api.listProjects();
        const project = projects.find((item) => item.name === name);
        if (project === undefined) {
          throw new Error('项目不存在');
        }
        const before = (await api.listImageAssets(project.id)).length;
        const blob = await api.getImageBlob(id);
        const size = blob.size;
        const type = blob.type;
        // A-05：降级路径读回字节内容必须与上传载荷逐字节一致（不仅体积一致）
        const actual = new Uint8Array(await blob.arrayBuffer());
        const expected = Uint8Array.from(atob(pngBase64), (ch) => ch.charCodeAt(0));
        const bytesMatch =
          actual.length === expected.length && actual.every((v, i) => v === expected[i]);
        await api.deleteImage(id);
        const after = (await api.listImageAssets(project.id)).length;
        let readFailed = false;
        try {
          await api.getImageBlob(id);
        } catch {
          readFailed = true;
        }
        return { size, type, before, after, readFailed, bytesMatch };
      },
      { url: PERSISTENCE_URL, name: PROJECT_NAME, id: imageId, pngBase64: TEST_PNG_BASE64 },
    );

    // 原图 Blob 零损读取（IDB 降级 store 承载），删除后方不再可读
    expect(result.size).toBe(TEST_IMAGE.buffer.length);
    expect(result.type).toBe('image/png');
    expect(result.bytesMatch).toBe(true);
    expect(result.before).toBe(1);
    expect(result.after).toBe(0);
    expect(result.readFailed).toBe(true);
    expect(jsErrors).toEqual([]);
  });

  test('② SAHPool 冲突：banner 双语 + 主路径写被拒 + IDB 降级可读写', async ({ page }) => {
    const jsErrors: string[] = [];
    page.on('pageerror', (err) => jsErrors.push(err.message));

    await disableNativePicker(page);
    await disableOpfs(page);

    await gotoHash(page, '#/projects');
    await createProject(page, PROJECT_NAME);
    await gotoHash(page, '#/images');
    await uploadImage(page);

    // 公开 API 注入冲突结论（不是业务替身）
    const probe = await page.evaluate(
      async ({ url }): Promise<{
        primaryDenied: boolean;
        detail: string;
        opfsWriteRejected: boolean;
        capability: ReturnType<AppApi['getCapabilities']>;
      }> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        api.applySqliteProbe({ ok: false, reason: 'sahpool-conflict' });
        let primaryDenied = false;
        let detail = '';
        try {
          api.assertPrimaryWritable();
        } catch (error) {
          primaryDenied = true;
          const candidate = error as { detail?: unknown };
          detail = typeof candidate.detail === 'string' ? candidate.detail : '';
        }
        let opfsWriteRejected = false;
        try {
          await api.createOpfsBinaryAdapter().putImageBlob('e2e-primary-write', new Blob(['x']), 1);
        } catch {
          opfsWriteRejected = true;
        }
        return { primaryDenied, detail, opfsWriteRejected, capability: api.getCapabilities() };
      },
      { url: PERSISTENCE_URL },
    );

    expect(probe.primaryDenied).toBe(true);
    expect(probe.detail).toBe('SAHPOOL_CONFLICT');
    expect(probe.opfsWriteRejected).toBe(true);
    expect(probe.capability.binary).toBe('indexeddb');
    expect(probe.capability.metadata).toBe('indexeddb');
    expect(probe.capability.writableOnPrimary).toBe(false);
    expect(probe.capability.noticeKey).toBe('storage.degraded.otherTab');

    // 中文 banner：aria-label 为新值「存储空间状态」，不占用冻结可访问名
    const zhBanner = page.getByLabel('存储空间状态');
    await expect(zhBanner).toBeVisible();
    await expect(zhBanner).toContainText('另一个标签页正在使用图像库');

    // 冲突前已上传的原图仍可读（此刻自适应端口已切到 IDB 降级适配器）
    const ids = await listTestImageIds(page, PROJECT_NAME);
    expect(ids).toHaveLength(1);
    const readable = await page.evaluate(
      async ({ url, id }): Promise<number> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        return (await api.getImageBlob(id)).size;
      },
      { url: PERSISTENCE_URL, id: ids[0] },
    );
    expect(readable).toBe(TEST_IMAGE.buffer.length);

    // 冲突后 IDB 降级 store 仍可读写：直接用公开的降级适配器做一次往返
    const fallbackRoundTrip = await page.evaluate(
      async ({ url }): Promise<number> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        const binary = api.createIdbBinaryAdapter();
        const id = 'e2e-fallback-rw';
        const payload = new Blob([new Uint8Array([1, 2, 3])], { type: 'application/octet-stream' });
        await binary.putImageBlob(id, payload, payload.size);
        const size = (await binary.getImageBlob(id)).size;
        await binary.deleteImageBlob(id);
        return size;
      },
      { url: PERSISTENCE_URL },
    );
    expect(fallbackRoundTrip).toBe(3);

    // A-06 补强：冲突后经应用公开写入 API 上传，必须落 IDB 降级区且原图字节可读回
    const postConflict = await page.evaluate(
      async ({ url, name, pngBase64 }): Promise<{
        fallbackHas: boolean; opfsHas: boolean; bytesMatch: boolean; id: string;
      }> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        const projects = await api.listProjects();
        const project = projects.find((item) => item.name === name);
        if (project === undefined) {
          throw new Error('项目不存在');
        }
        const source = await api.ensureDefaultSource(project.id);
        const bytes = Uint8Array.from(atob(pngBase64), (ch) => ch.charCodeAt(0));
        const meta = await api.putImage({
          projectId: project.id,
          sourceId: source.id,
          file: new File([bytes], 'qa2-after-conflict.png', { type: 'image/png' }),
        });
        const fallbackIds = await api.createIdbBinaryAdapter().listFallbackImageIds();
        const opfsIds = await api.createOpfsBinaryAdapter().listOpfsImageIds();
        const blob = await api.getImageBlob(meta.id);
        const actual = new Uint8Array(await blob.arrayBuffer());
        const expected = Uint8Array.from(atob(pngBase64), (ch) => ch.charCodeAt(0));
        return {
          fallbackHas: fallbackIds.includes(meta.id),
          opfsHas: opfsIds.includes(meta.id),
          bytesMatch:
            actual.length === expected.length && actual.every((v, i) => v === expected[i]),
          id: meta.id,
        };
      },
      { url: PERSISTENCE_URL, name: PROJECT_NAME, pngBase64: TEST_PNG_BASE64 },
    );
    expect(postConflict.fallbackHas).toBe(true);
    expect(postConflict.opfsHas).toBe(false);
    expect(postConflict.bytesMatch).toBe(true);
    await page.evaluate(
      async ({ url, id }) => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        await api.deleteImageCascade(id);
      },
      { url: PERSISTENCE_URL, id: postConflict.id },
    );

    // 英文 banner：切换语言后文案同步（双语同构）
    await page.getByRole('button', { name: '切换语言' }).click();
    await page.getByRole('menuitem', { name: 'English' }).click();
    const enBanner = page.getByLabel('Storage status');
    await expect(enBanner).toBeVisible();
    await expect(enBanner).toContainText('Another tab is using the image library');

    expect(jsErrors).toEqual([]);
  });

  test('③ 迁移 marker 存在时重启续跑不丢数据', async ({ page }) => {
    const jsErrors: string[] = [];
    page.on('pageerror', (err) => jsErrors.push(err.message));

    await disableNativePicker(page);
    // 禁用 OPFS → SQLite/SAHPool 亦不可用 → 元数据单源固定在降级 IDB，
    // 使 v2 预置的两条记录都能被 listImageAssets 读到（避免 SQLite 主源下 legacy 副本不可见）。
    await disableOpfs(page);

    // 预置真实 v2 库 + 中断会话 marker：第二张图仍带 blob 等待续跑
    await page.addInitScript((seed) => {
      if (sessionStorage.getItem('e2e-v2-storage-seeded') === '1') {
        return;
      }
      sessionStorage.setItem('e2e-v2-storage-seeded', '1');
      localStorage.setItem('vision-studio-last-project', seed.projectId);
      localStorage.setItem('vision-studio-storage-migration', JSON.stringify({
        schema: 4,
        phase: 'images',
        lastId: seed.firstId,
        done: 1,
        total: 2,
        updatedAt: '2020-01-01T00:00:00.000Z',
      }));

      const bytes = Uint8Array.from(atob(seed.pngBase64), (ch) => ch.charCodeAt(0));
      const blob = new Blob([bytes], { type: 'image/png' });
      const opening = indexedDB.open('vision-studio', 2);
      opening.onupgradeneeded = () => {
        const db = opening.result;
        const tx = opening.transaction;
        if (tx === null) {
          return;
        }
        const projects = db.createObjectStore('projects', { keyPath: 'id' });
        projects.createIndex('updatedAt', 'updatedAt');
        const sources = db.createObjectStore('imageSources', { keyPath: 'id' });
        sources.createIndex('projectId', 'projectId');
        const images = db.createObjectStore('images', { keyPath: 'id' });
        images.createIndex('projectId', 'projectId');
        images.createIndex('projectId_createdAt', ['projectId', 'createdAt']);
        db.createObjectStore('thumbs', { keyPath: 'id' });
        const models = db.createObjectStore('models', { keyPath: 'id' });
        models.createIndex('projectId', 'projectId');
        const annotations = db.createObjectStore('annotations', { keyPath: 'id' });
        annotations.createIndex('imageId', 'imageId');
        annotations.createIndex('projectId', 'projectId');

        tx.objectStore('projects').put({
          id: seed.projectId,
          name: seed.projectName,
          createdAt: '2020-01-01T00:00:00.000Z',
          updatedAt: '2020-01-02T00:00:00.000Z',
          graph: { nodes: [], edges: [] },
          labels: ['目标'],
          stats: {
            imageCount: 2, nodeCount: 0, annotationCount: 0, modelCount: 0,
          },
        });
        tx.objectStore('imageSources').put({
          id: seed.sourceId,
          projectId: seed.projectId,
          name: '默认图像源',
          kind: 'gallery',
          isDefault: true,
          createdAt: '2020-01-01T00:00:00.000Z',
        });
        const base = {
          projectId: seed.projectId,
          sourceId: seed.sourceId,
          width: 32,
          height: 32,
          sizeBytes: bytes.length,
          mimeType: 'image/png',
          thumbWidth: 32,
          thumbHeight: 32,
        };
        // 第一张：上一会话已迁移（无 blob）
        tx.objectStore('images').put({
          ...base,
          id: seed.firstId,
          fileName: 'legacy-one.png',
          createdAt: '2020-01-01T00:00:00.000Z',
        });
        // 第二张：仍为 v2 legacy（带 blob），等待本次续跑
        tx.objectStore('images').put({
          ...base,
          id: seed.secondId,
          fileName: 'legacy-two.png',
          createdAt: '2020-01-02T00:00:00.000Z',
          blob,
        });
      };
      opening.onsuccess = () => {
        opening.result.close();
      };
    }, {
      projectId: 'storage-legacy-project',
      projectName: '老库项目',
      sourceId: 'storage-legacy-source',
      firstId: 'legacy-img-1',
      secondId: 'legacy-img-2',
      pngBase64: TEST_PNG_BASE64,
    });

    await gotoHash(page, '#/projects');
    await expect(page.getByRole('heading', { name: '老库项目', exact: true })).toBeVisible();

    // 后台迁移续跑完成（不阻断首屏，故用 poll 等待 marker）
    await expect.poll(async () => page.evaluate(() => {
      const raw = localStorage.getItem('vision-studio-storage-migration');
      if (raw === null) {
        return 'none';
      }
      try {
        return String((JSON.parse(raw) as { phase?: unknown }).phase ?? 'none');
      } catch {
        return 'none';
      }
    })).toBe('done');

    const readState = async (): Promise<{
      ids: string[];
      names: string[];
      secondBlobReadable: boolean;
      secondBytesMatch: boolean;
      secondLegacyStripped: boolean;
    }> => page.evaluate(
      async ({ url, projectId, secondId, pngBase64 }): Promise<{
        ids: string[]; names: string[]; secondBlobReadable: boolean;
        secondBytesMatch: boolean; secondLegacyStripped: boolean;
      }> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        const metas = await api.listImageAssets(projectId);
        let secondBlobReadable = false;
        let secondBytesMatch = false;
        try {
          const blob = await api.getImageBlob(secondId);
          secondBlobReadable = blob.size > 0;
          // A-03：续搬运后的字节内容必须与 v2 legacy blob 逐字节一致
          const actual = new Uint8Array(await blob.arrayBuffer());
          const expected = Uint8Array.from(atob(pngBase64), (ch) => ch.charCodeAt(0));
          secondBytesMatch =
            actual.length === expected.length && actual.every((v, i) => v === expected[i]);
        } catch {
          secondBlobReadable = false;
        }
        const secondLegacyStripped = await new Promise<boolean>((resolve, reject) => {
          const opening = indexedDB.open('vision-studio');
          opening.onerror = () => reject(opening.error ?? new Error('IndexedDB 打开失败'));
          opening.onsuccess = () => {
            const db = opening.result;
            const request = db.transaction('images', 'readonly').objectStore('images').get(secondId);
            request.onsuccess = () => {
              const record = request.result as { blob?: unknown } | undefined;
              resolve(record !== undefined && record.blob === undefined);
              db.close();
            };
            request.onerror = () => reject(request.error ?? new Error('读取 images 失败'));
          };
        });
        return {
          ids: metas.map((meta) => meta.id),
          names: metas.map((meta) => meta.fileName),
          secondBlobReadable,
          secondBytesMatch,
          secondLegacyStripped,
        };
      },
      {
        url: PERSISTENCE_URL,
        projectId: 'storage-legacy-project',
        secondId: 'legacy-img-2',
        pngBase64: TEST_PNG_BASE64,
      },
    );

    const first = await readState();
    expect(first.ids.sort()).toEqual(['legacy-img-1', 'legacy-img-2']);
    expect(first.names.sort()).toEqual(['legacy-one.png', 'legacy-two.png']);
    expect(first.secondBlobReadable).toBe(true);
    expect(first.secondBytesMatch).toBe(true);
    expect(first.secondLegacyStripped).toBe(true);

    // 重启（新会话）：marker 已完成，不重复搬运、不丢数据
    await reloadPage(page);
    await expect(page.getByRole('heading', { name: '老库项目', exact: true })).toBeVisible();
    const second = await readState();
    expect(second.ids.sort()).toEqual(first.ids.sort());
    expect(second.names.sort()).toEqual(first.names.sort());
    expect(second.secondBlobReadable).toBe(true);
    expect(second.secondBytesMatch).toBe(true);
    expect(jsErrors).toEqual([]);
  });

  test('④ A-01 模型零字节：models 记录无 bytes，列表 API 仅返回 ModelMeta', async ({ page }) => {
    const jsErrors: string[] = [];
    page.on('pageerror', (err) => jsErrors.push(err.message));

    await disableNativePicker(page);
    await gotoHash(page, '#/projects');
    await createProject(page, PROJECT_A01);

    const created = await page.evaluate(
      async ({ url, name }): Promise<{ projectId: string; modelId: string; builtinId: string }> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        const projects = await api.listProjects();
        const project = projects.find((item) => item.name === name);
        if (project === undefined) {
          throw new Error('项目不存在');
        }
        const model = await api.saveModel(
          project.id,
          new File([new Uint8Array([1, 2, 3, 4, 5])], 'qa2-zero-bytes.onnx', {
            type: 'application/octet-stream',
          }),
        );
        const builtin = await api.saveBuiltinModel({
          id: 'builtin:qa2-zero-bytes',
          key: 'qa2-zero-bytes',
          name: 'QA2 零字节内置模型',
          task: 'detect',
          repoId: 'qa2/local',
          fileName: 'qa2-builtin.onnx',
          sizeBytes: 3,
          inputWidth: 32,
          inputHeight: 32,
          classLabels: [],
        }, new Uint8Array([7, 8, 9]));
        return { projectId: project.id, modelId: model.id, builtinId: builtin.id };
      },
      { url: PERSISTENCE_URL, name: PROJECT_A01 },
    );

    // 直接读 IndexedDB models store：记录字段必须严格等于 ModelMeta，不得含 bytes
    const stored = await readStoreRecords(page, 'models');
    expect(stored.length).toBeGreaterThanOrEqual(2);
    for (const record of stored) {
      expect(Object.keys(record).sort()).toEqual(MODEL_META_KEYS);
      expect('bytes' in record).toBe(false);
    }

    // 经公开列表 API 返回的同样只有 ModelMeta 字段
    const listed = await page.evaluate(
      async ({ url, projectId }): Promise<{
        projectModels: Array<Record<string, unknown>>;
        builtins: Array<Record<string, unknown>>;
        bytesRoundTrip: boolean;
      }> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        const projectModels = (await api.listModels(projectId)) as unknown as Array<Record<string, unknown>>;
        const builtins = (await api.listBuiltinModels()) as unknown as Array<Record<string, unknown>>;
        const bytes = await api.getModelBytes('builtin:qa2-zero-bytes');
        return {
          projectModels,
          builtins,
          bytesRoundTrip: bytes.length === 3 && bytes[0] === 7 && bytes[1] === 8 && bytes[2] === 9,
        };
      },
      { url: PERSISTENCE_URL, projectId: created.projectId },
    );
    expect(listed.projectModels).toHaveLength(1);
    expect(listed.builtins).toHaveLength(1);
    for (const record of [...listed.projectModels, ...listed.builtins]) {
      expect(Object.keys(record).sort()).toEqual(MODEL_META_KEYS);
      expect('bytes' in record).toBe(false);
    }
    // 字节本身仍可通过冻结 API 取回（列表不读字节，但推理路径不受影响）
    expect(listed.bytesRoundTrip).toBe(true);
    expect(created.modelId.length).toBeGreaterThan(0);
    expect(created.builtinId).toBe('builtin:qa2-zero-bytes');
    expect(jsErrors).toEqual([]);
  });

  test('⑤ A-02 跨会话内置模型缓存：刷新后仍显示已下载且字节可读', async ({ page }) => {
    const jsErrors: string[] = [];
    page.on('pageerror', (err) => jsErrors.push(err.message));

    await disableNativePicker(page);
    await gotoHash(page, '#/projects');
    await createProject(page, PROJECT_A02);

    const builtinId = 'builtin:qa2-cross-session';
    await page.evaluate(
      async ({ url, id }): Promise<void> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        await api.saveBuiltinModel({
          id,
          key: 'qa2-cross-session',
          name: 'QA2 跨会话缓存模型',
          task: 'detect',
          repoId: 'qa2/local',
          fileName: 'qa2-cross-session.onnx',
          sizeBytes: 4,
          inputWidth: 32,
          inputHeight: 32,
          classLabels: [],
        }, new Uint8Array([1, 3, 5, 7]));
      },
      { url: PERSISTENCE_URL, id: builtinId },
    );

    // 新会话：不重新下载（无网络请求），元数据仍在、字节仍可读
    await reloadPage(page);
    // bootstrapStorage 的 Phase1 探测是异步的；等能力状态落地后再走二进制读路径
    await expect.poll(async () => page.evaluate(
      async ({ url }) => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        return api.getCapabilities().binary;
      },
      { url: PERSISTENCE_URL },
    )).toBe('opfs');
    const cached = await page.evaluate(
      async ({ url, id }): Promise<{
        listed: boolean; bytesRoundTrip: boolean; recordHasBytes: boolean; bytesError: string;
      }> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        const listed = (await api.listBuiltinModels()).some((model) => model.id === id);
        let bytes: Uint8Array = new Uint8Array();
        let bytesError = '';
        try {
          bytes = await api.getModelBytes(id);
        } catch (error) {
          bytesError = error instanceof Error ? error.message : JSON.stringify(error);
        }
        const records = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
          const opening = indexedDB.open('vision-studio');
          opening.onerror = () => reject(opening.error ?? new Error('IndexedDB 打开失败'));
          opening.onsuccess = () => {
            const db = opening.result;
            const request = db.transaction('models', 'readonly').objectStore('models').get(id);
            request.onsuccess = () => {
              resolve(request.result === undefined
                ? []
                : [request.result as Record<string, unknown>]);
              db.close();
            };
            request.onerror = () => reject(request.error ?? new Error('读取 models 失败'));
          };
        });
        return {
          listed,
          bytesRoundTrip:
            bytes.length === 4 && bytes[0] === 1 && bytes[1] === 3 &&
            bytes[2] === 5 && bytes[3] === 7,
          recordHasBytes: records.length === 1 && 'bytes' in records[0],
          bytesError,
        };
      },
      { url: PERSISTENCE_URL, id: builtinId },
    );
    expect(cached.listed).toBe(true);
    expect(cached.bytesError).toBe('');
    expect(cached.bytesRoundTrip).toBe(true);
    expect(cached.recordHasBytes).toBe(false);
    expect(jsErrors).toEqual([]);
  });

  test('⑥ A-04 queryImages：200 行上限 + keyset 游标 + 组合筛选排序 + 无二进制字段', async ({ page }) => {
    const jsErrors: string[] = [];
    page.on('pageerror', (err) => jsErrors.push(err.message));

    // 禁用 OPFS → metadata 明确降级为 IndexedDB，queryImages 走 v4 复合索引路径
    await disableNativePicker(page);
    await disableOpfs(page);
    await gotoHash(page, '#/projects');
    await createProject(page, PROJECT_A04);

    const total = 210;
    const seeded = await page.evaluate(
      async ({ url, name, count }): Promise<{ projectId: string; sourceId: string }> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        const projects = await api.listProjects();
        const project = projects.find((item) => item.name === name);
        if (project === undefined) {
          throw new Error('项目不存在');
        }
        const source = await api.ensureDefaultSource(project.id);

        // 真实 IDB 记录（纯元数据 + 对应降级 Blob，避免启动对账误标失效）
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const opening = indexedDB.open('vision-studio');
          opening.onerror = () => reject(opening.error ?? new Error('IndexedDB 打开失败'));
          opening.onsuccess = () => resolve(opening.result);
        });
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(['images', 'imageBlobs'], 'readwrite');
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('播种 images 失败'));
          tx.onabort = () => reject(tx.error ?? new Error('播种 images 中止'));
          for (let i = 0; i < count; i += 1) {
            const suffix = String(i).padStart(4, '0');
            const id = `qa2-query-${suffix}`;
            tx.objectStore('images').put({
              id,
              projectId: project.id,
              sourceId: source.id,
              fileName: `qa2-img-${suffix}.png`,
              width: 32,
              height: 32,
              sizeBytes: 100 + i,
              mimeType: 'image/png',
              createdAt: new Date(Date.UTC(2021, 0, 1, 0, 0, i)).toISOString(),
              thumbWidth: 32,
              thumbHeight: 32,
            });
            tx.objectStore('imageBlobs').put({
              id,
              blob: new Blob([new Uint8Array([i & 0xff])], { type: 'application/octet-stream' }),
            });
          }
        });
        db.close();
        return { projectId: project.id, sourceId: source.id };
      },
      { url: PERSISTENCE_URL, name: PROJECT_A04, count: total },
    );

    const result = await page.evaluate(
      async ({ url, projectId, sourceId }): Promise<{
        firstCount: number;
        cursorKeys: string[];
        cursorValueType: string;
        cursorIdType: string;
        badRowKeys: string[];
        sortedDesc: boolean;
        invalidCount: number;
        secondCount: number;
        secondCursorNull: boolean;
        overlap: number;
        fileNameRows: string[];
        fileNameMatch: boolean;
        fileNameSorted: boolean;
        rangeRows: number;
        rangeSorted: boolean;
      }> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        const page1 = await api.queryImages({
          filter: { projectId },
          sortBy: 'createdAt',
          sortDir: 'desc',
          limit: 200,
        });
        const cursor = page1.nextCursor;
        const page2 = cursor === null
          ? { rows: [], nextCursor: null }
          : await api.queryImages({
            filter: { projectId },
            sortBy: 'createdAt',
            sortDir: 'desc',
            limit: 200,
            cursor,
          });

        const forbidden = new Set(['blob', 'bytes', 'arrayBuffer', 'file', 'data']);
        const badRowKeys: string[] = [];
        for (const row of page1.rows) {
          for (const key of Object.keys(row)) {
            if (forbidden.has(key.toLowerCase())) {
              badRowKeys.push(`${row.id}:${key}`);
            }
          }
        }
        const sortedDesc = page1.rows.every(
          (row, i) => i === 0 || page1.rows[i - 1].createdAt >= row.createdAt,
        );
        const page1Ids = new Set(page1.rows.map((row) => row.id));
        const overlap = page2.rows.filter((row) => page1Ids.has(row.id)).length;

        // 组合筛选：文件名包含 + 体积区间 + 分辨率 + 文件名升序
        const fileNamePage = await api.queryImages({
          filter: {
            projectId,
            sourceIds: [sourceId],
            fileNameContains: 'qa2-img-001',
            sizeMin: 110,
            sizeMax: 119,
            widthMin: 32,
            widthMax: 32,
          },
          sortBy: 'fileName',
          sortDir: 'asc',
          limit: 50,
        });
        const fileNameRows = fileNamePage.rows.map((row) => row.fileName);
        const fileNameMatch = fileNamePage.rows.every(
          (row) => row.sizeBytes >= 110 && row.sizeBytes <= 119 &&
            row.sourceId === sourceId && row.fileName.includes('qa2-img-001'),
        );
        const fileNameSorted = fileNameRows.every(
          (name, i) => i === 0 || fileNameRows[i - 1] <= name,
        );

        // 时间区间筛选 + 升序
        const ranged = await api.queryImages({
          filter: {
            projectId,
            createdFrom: '2021-01-01T00:00:05.000Z',
            createdTo: '2021-01-01T00:00:09.000Z',
          },
          sortBy: 'createdAt',
          sortDir: 'asc',
          limit: 50,
        });
        const rangeRows = ranged.rows.length;
        const rangeSorted = ranged.rows.every(
          (row, i) =>
            i === 0 || ranged.rows[i - 1].createdAt <= row.createdAt,
        );

        return {
          firstCount: page1.rows.length,
          cursorKeys: cursor === null ? [] : Object.keys(cursor).sort(),
          cursorValueType: cursor === null ? 'none' : typeof cursor.value,
          cursorIdType: cursor === null ? 'none' : typeof cursor.id,
          badRowKeys,
          sortedDesc,
          invalidCount: page1.rows.filter((row) => row.invalid).length,
          secondCount: page2.rows.length,
          secondCursorNull: page2.nextCursor === null,
          overlap,
          fileNameRows,
          fileNameMatch,
          fileNameSorted,
          rangeRows,
          rangeSorted,
        };
      },
      { url: PERSISTENCE_URL, projectId: seeded.projectId, sourceId: seeded.sourceId },
    );

    // 200 条硬上限 + keyset 第二页补齐剩余 10 条
    expect(result.firstCount).toBe(200);
    expect(result.cursorKeys).toEqual(['id', 'value']);
    expect(result.cursorValueType).toBe('string');
    expect(result.cursorIdType).toBe('string');
    expect(result.badRowKeys).toEqual([]);
    expect(result.sortedDesc).toBe(true);
    expect(result.invalidCount).toBe(0);
    expect(result.secondCount).toBe(total - 200);
    expect(result.secondCursorNull).toBe(true);
    expect(result.overlap).toBe(0);

    // 组合筛选 / 多字段排序真实生效（不是只返回第一页）
    expect(result.fileNameRows).toEqual(
      Array.from({ length: 10 }, (_, i) => `qa2-img-${String(10 + i).padStart(4, '0')}.png`),
    );
    expect(result.fileNameMatch).toBe(true);
    expect(result.fileNameSorted).toBe(true);
    expect(result.rangeRows).toBe(5);
    expect(result.rangeSorted).toBe(true);
    expect(jsErrors).toEqual([]);
  });

  test('⑦ A-07 级联删除：删源三方一致 → 删项目清空 → 重复删幂等', async ({ page }) => {
    const jsErrors: string[] = [];
    page.on('pageerror', (err) => jsErrors.push(err.message));

    // 保持 OPFS 可用，确保 listOpfsImageIds() 是真实文件枚举而非空数组
    await gotoHash(page, '#/projects');
    await createProject(page, PROJECT_A07);

    const created = await page.evaluate(
      async ({ url, name, pngBase64 }): Promise<{
        projectId: string; sourceId: string; imageId: string; modelIds: string[];
      }> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        const projects = await api.listProjects();
        const project = projects.find((item) => item.name === name);
        if (project === undefined) {
          throw new Error('项目不存在');
        }
        const source = await api.createSource(project.id, 'QA2级联源', 'gallery');
        const bytes = Uint8Array.from(atob(pngBase64), (ch) => ch.charCodeAt(0));
        const meta = await api.putImage({
          projectId: project.id,
          sourceId: source.id,
          file: new File([bytes], 'qa2-cascade.png', { type: 'image/png' }),
        });
        await api.saveAnnotation({
          id: 'qa2-cascade-annotation',
          projectId: project.id,
          imageId: meta.id,
          label: '目标',
          createdAt: new Date().toISOString(),
          shape: { type: 'rect', x: 0, y: 0, w: 4, h: 4 },
        });
        await api.saveModel(
          project.id,
          new File([new Uint8Array([9, 8, 7, 6])], 'qa2-cascade-model.onnx', {
            type: 'application/octet-stream',
          }),
        );
        return {
          projectId: project.id,
          sourceId: source.id,
          imageId: meta.id,
          modelIds: (await api.listModels(project.id)).map((model) => model.id),
        };
      },
      { url: PERSISTENCE_URL, name: PROJECT_A07, pngBase64: TEST_PNG_BASE64 },
    );

    // 前置状态：OPFS 文件、元数据、缩略图、标注均真实存在
    const before = await page.evaluate(
      async ({ url, projectId, imageId }): Promise<{
        opfsHas: boolean; metaHas: boolean; thumbHas: boolean; annHas: boolean;
      }> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        return {
          opfsHas: (await api.createOpfsBinaryAdapter().listOpfsImageIds()).includes(imageId),
          metaHas: (await api.listImageAssets(projectId)).some((meta) => meta.id === imageId),
          thumbHas: (await api.getThumbBlob(imageId)) !== undefined,
          annHas: (await api.listAnnotations(projectId, imageId)).length > 0,
        };
      },
      { url: PERSISTENCE_URL, projectId: created.projectId, imageId: created.imageId },
    );
    expect(before.opfsHas).toBe(true);
    expect(before.metaHas).toBe(true);
    expect(before.thumbHas).toBe(true);
    expect(before.annHas).toBe(true);

    // 删除源：返回被清理图像 id，三方同时无残留
    const deletedIds = await page.evaluate(
      async ({ url, sourceId }) => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        return (await api.deleteSourceCascade(sourceId)).imageIds;
      },
      { url: PERSISTENCE_URL, sourceId: created.sourceId },
    );
    expect(deletedIds).toContain(created.imageId);

    const afterSource = await page.evaluate(
      async ({ url, projectId, imageId }): Promise<{
        idbImageHas: boolean; thumbHas: boolean; annStoreHas: boolean; annListCount: number;
        opfsHas: boolean; fallbackHas: boolean; metaHas: boolean;
      }> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        const readIds = (store: string): Promise<string[]> =>
          new Promise<string[]>((resolve, reject) => {
            const opening = indexedDB.open('vision-studio');
            opening.onerror = () => reject(opening.error ?? new Error('IndexedDB 打开失败'));
            opening.onsuccess = () => {
              const db = opening.result;
              const request = db.transaction(store, 'readonly').objectStore(store).getAllKeys();
              request.onsuccess = () => {
                resolve(request.result.map((key) => String(key)));
                db.close();
              };
              request.onerror = () => reject(request.error ?? new Error(`读取 ${store} 失败`));
            };
          });
        return {
          idbImageHas: (await readIds('images')).includes(imageId),
          thumbHas: (await readIds('thumbs')).includes(imageId),
          annStoreHas: (await readIds('annotations')).includes('qa2-cascade-annotation'),
          annListCount: (await api.listAnnotations(projectId, imageId)).length,
          opfsHas: (await api.createOpfsBinaryAdapter().listOpfsImageIds()).includes(imageId),
          fallbackHas: (await api.createIdbBinaryAdapter().listFallbackImageIds()).includes(imageId),
          metaHas: (await api.listImageAssets(projectId)).some((meta) => meta.id === imageId),
        };
      },
      { url: PERSISTENCE_URL, projectId: created.projectId, imageId: created.imageId },
    );
    expect(afterSource.idbImageHas).toBe(false);
    expect(afterSource.thumbHas).toBe(false);
    expect(afterSource.annStoreHas).toBe(false);
    expect(afterSource.annListCount).toBe(0);
    expect(afterSource.opfsHas).toBe(false);
    expect(afterSource.fallbackHas).toBe(false);
    expect(afterSource.metaHas).toBe(false);

    // 重复删除同一图像 id：不抛错（FR-20）
    const repeatedImageDelete = await page.evaluate(
      async ({ url, imageId }): Promise<string> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        try {
          await api.deleteImageCascade(imageId);
          await api.deleteImage(imageId);
          return 'ok';
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      },
      { url: PERSISTENCE_URL, imageId: created.imageId },
    );
    expect(repeatedImageDelete).toBe('ok');

    // 删除项目：模型 / 源 / 项目 / 标注在 IDB 全部清空，OPFS 模型文件同步删除
    await page.evaluate(
      async ({ url, projectId }) => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        await api.deleteProjectCascade(projectId);
      },
      { url: PERSISTENCE_URL, projectId: created.projectId },
    );

    const afterProject = await page.evaluate(
      async ({ url, projectId, imageId, modelIds, sourceId }): Promise<{
        projectStillListed: boolean;
        idbProjectHas: boolean;
        idbSourceHas: boolean;
        idbModelIds: string[];
        idbAnnotationIds: string[];
        idbImageIds: string[];
        sources: string[];
        models: string[];
        imageMetas: string[];
        opfsImages: string[];
        opfsModels: string[];
      }> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        const readIds = (store: string): Promise<string[]> =>
          new Promise<string[]>((resolve, reject) => {
            const opening = indexedDB.open('vision-studio');
            opening.onerror = () => reject(opening.error ?? new Error('IndexedDB 打开失败'));
            opening.onsuccess = () => {
              const db = opening.result;
              const request = db.transaction(store, 'readonly').objectStore(store).getAllKeys();
              request.onsuccess = () => {
                resolve(request.result.map((key) => String(key)));
                db.close();
              };
              request.onerror = () => reject(request.error ?? new Error(`读取 ${store} 失败`));
            };
          });
        const storedModelIds = await readIds('models');
        return {
          projectStillListed: (await api.listProjects()).some((p) => p.id === projectId),
          idbProjectHas: (await readIds('projects')).includes(projectId),
          idbSourceHas: (await readIds('imageSources')).includes(sourceId),
          idbModelIds: modelIds.filter((id) => storedModelIds.includes(id)),
          idbAnnotationIds: (await readIds('annotations')).filter((id) => id === 'qa2-cascade-annotation'),
          idbImageIds: (await readIds('images')).filter((id) => id === imageId),
          sources: (await api.listSources(projectId)).map((s) => s.id),
          models: (await api.listModels(projectId)).map((m) => m.id),
          imageMetas: (await api.listImageAssets(projectId)).map((m) => m.id),
          opfsImages: (await api.createOpfsBinaryAdapter().listOpfsImageIds())
            .filter((id) => id === imageId),
          opfsModels: (await api.createOpfsBinaryAdapter().listOpfsModelIds())
            .filter((id) => modelIds.includes(id)),
        };
      },
      {
        url: PERSISTENCE_URL,
        projectId: created.projectId,
        imageId: created.imageId,
        modelIds: created.modelIds,
        sourceId: created.sourceId,
      },
    );
    expect(afterProject.projectStillListed).toBe(false);
    expect(afterProject.idbProjectHas).toBe(false);
    expect(afterProject.idbSourceHas).toBe(false);
    expect(afterProject.idbModelIds).toEqual([]);
    expect(afterProject.idbAnnotationIds).toEqual([]);
    expect(afterProject.idbImageIds).toEqual([]);
    expect(afterProject.sources).toEqual([]);
    expect(afterProject.models).toEqual([]);
    expect(afterProject.imageMetas).toEqual([]);
    expect(afterProject.opfsImages).toEqual([]);
    expect(afterProject.opfsModels).toEqual([]);

    // 场景前置：列表 API 确实返回过模型 id，否则上面的过滤断言可能空集误判
    expect(created.modelIds.length).toBeGreaterThan(0);

    // 重复删除同一项目 id：不抛错
    const repeatedProjectDelete = await page.evaluate(
      async ({ url, projectId }): Promise<string> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        try {
          await api.deleteProjectCascade(projectId);
          return 'ok';
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      },
      { url: PERSISTENCE_URL, projectId: created.projectId },
    );
    expect(repeatedProjectDelete).toBe('ok');
    expect(jsErrors).toEqual([]);
  });

  test('⑧ NFR-03 SQLite wasm 懒加载：后台可请求但不阻塞首屏渲染', async ({ page }) => {
    const jsErrors: string[] = [];
    page.on('pageerror', (err) => jsErrors.push(err.message));

    // 记录 sqlite3.wasm 请求（worker 内发起，仍归属本 page 的网络事件）
    const wasmRequests: Array<{ url: string; at: number }> = [];
    page.on('request', (request) => {
      if (/sqlite3\.wasm(\?|$)/i.test(request.url())) {
        wasmRequests.push({ url: request.url(), at: Date.now() });
      }
    });

    // 人为把 wasm 响应延迟 3s：若首屏关键路径真的依赖它，可见时间必然越过该阈值
    await page.route('**/vendor/sqlite/sqlite3.wasm', async (route) => {
      await new Promise<void>((resolve) => setTimeout(resolve, 3000));
      await route.continue();
    });

    // 先造一个项目 + 一张图：让启动对账 resumeMigrationIfNeeded/reconcileStorage
    // 必然经自适应 QueryPorts 查询，从而复现「后台提前触发 wasm」的时序。
    await gotoHash(page, '#/projects');
    const projectName = 'QA2-NFR03首屏';
    await createProject(page, projectName);
    await page.evaluate(
      async ({ url, name, pngBase64 }): Promise<void> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        const project = (await api.listProjects()).find((item) => item.name === name);
        if (project === undefined) {
          throw new Error('项目不存在');
        }
        const source = await api.ensureDefaultSource(project.id);
        const bytes = Uint8Array.from(atob(pngBase64), (ch) => ch.charCodeAt(0));
        await api.putImage({
          projectId: project.id,
          sourceId: source.id,
          file: new File([bytes], 'qa2-nfr03.png', { type: 'image/png' }),
        });
      },
      { url: PERSISTENCE_URL, name: projectName, pngBase64: TEST_PNG_BASE64 },
    );

    // 只观测 reload 这一次首屏；wasm 响应被人为延迟 3s
    wasmRequests.length = 0;
    const navStart = Date.now();
    await reloadPage(page);
    await expect(page.getByRole('button', { name: '新建项目' }).first()).toBeVisible();
    const firstScreenMs = Date.now() - navStart;
    const beforeQuery = wasmRequests.slice();

    // 首屏可见后再观察 2s，捕获后台对账「可能」迟到的 wasm 请求；不等待它完成
    const observeDeadline = Date.now() + 2000;
    while (wasmRequests.length === 0 && Date.now() < observeDeadline) {
      await page.waitForTimeout(100);
    }

    const perf = await page.evaluate(() => {
      const fcp = performance.getEntriesByType('paint')
        .find((entry) => entry.name === 'first-contentful-paint');
      return {
        fcpMs: fcp === undefined ? null : Math.round(fcp.startTime),
        wasmResources: performance.getEntriesByType('resource')
          .filter((entry) => /sqlite3\.wasm(\?|$)/i.test(entry.name))
          .map((entry) => ({
            start: Math.round(entry.startTime),
            duration: Math.round(entry.duration),
          })),
      };
    });

    // 显式调用 queryImages：若后台尚未探测，此刻必然触发 wasm 加载（懒加载语义）
    await page.evaluate(
      async ({ url }): Promise<void> => {
        const api = (await import(/* @vite-ignore */ url)) as AppApi;
        await api.queryImages({
          filter: { projectId: 'qa2-nfr03-nonexistent' },
          sortBy: 'createdAt',
          sortDir: 'desc',
          limit: 200,
        });
      },
      { url: PERSISTENCE_URL },
    );
    await expect.poll(() => wasmRequests.length).toBeGreaterThan(0);

    /**
     * 观测事实：首屏可见瞬间尚无 sqlite3.wasm 请求；后台对账随后才发起，且响应被
     * 人为延迟 3s 也不会推迟首屏（FCP 与首屏可见均在数百毫秒级）。
     */
    // 判定标准（NFR-03）：后台 wasm 请求即便被人为延迟 3s，首屏仍在 3s 内可见
    expect(firstScreenMs).toBeLessThan(3000);
    expect(perf.fcpMs).not.toBeNull();
    expect(perf.fcpMs as number).toBeLessThan(3000);
    // 后台提前请求可接受（仅记录），但显式查询必须能观测到 wasm 请求
    expect(wasmRequests.length).toBeGreaterThan(0);
    expect(beforeQuery.length).toBeLessThanOrEqual(1);
    expect(jsErrors).toEqual([]);
  });
});
