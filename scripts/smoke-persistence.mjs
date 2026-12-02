/**
 * T03 持久化层 node 端冒烟脚本（fake-indexeddb 模拟 IndexedDB，脚本不随工程分发）。
 * 用法：node smoke-persistence.mjs <vision-studio工程根目录>
 * 原理：临时工程通过相对路径安装该工程 src/persistence + src/shared 源码，
 * 装 fake-indexeddb 后以 tsx 转译 import，跑全链路 CRUD 验证；结束后自清理。
 */
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';

const projectRoot = resolve(process.argv[2] ?? '.');
const tmpDir = resolve(projectRoot, '..', '.t03-smoke-tmp');

// 1) 建临时工程：源码拷贝进去（file: 目录依赖需要 package.json，为不污染 src 树改用拷贝）
rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(tmpDir, { recursive: true });
cpSync(resolve(projectRoot, 'src/persistence'), resolve(tmpDir, 'vendor-src/persistence'), { recursive: true });
cpSync(resolve(projectRoot, 'src/shared'), resolve(tmpDir, 'vendor-src/shared'), { recursive: true });
writeFileSync(
  resolve(tmpDir, 'package.json'),
  JSON.stringify({ name: 't03-smoke', private: true, type: 'module' }, null, 2),
  'utf8',
);

// 2) 安装依赖：fake-indexeddb + tsx（运行 TS）
const install = spawnSync(
  'npm',
  [
    'install',
    '--no-save',
    '--loglevel=error',
    'fake-indexeddb',
    'tsx',
    'idb',
    'nanoid',
  ],
  { cwd: tmpDir, stdio: 'pipe', encoding: 'utf8', shell: process.platform === 'win32' },
);
if (install.status !== 0) {
  console.error('[install failed]', install.stdout, install.stderr);
  rmSync(tmpDir, { recursive: true, force: true });
  process.exit(1);
}

// 3) 生成并执行冒烟脚本（覆盖全部 8 个模块关键路径 + 红线断言）
const smoke = `
import 'fake-indexeddb/auto';
import assert from 'node:assert';

/* Node 环境最小图形栈 polyfill（仅冒烟脚本内，不进工程运行时）：
 * - createImageBitmap：解析 PNG IHDR 得宽高（覆盖 1x1 PNG 即可驱动全链路）；
 * - OffscreenCanvas：drawImage 空实现 + convertToBlob 返回最小合法 Blob。
 * 工程真实运行环境（浏览器）有原生实现，无需任何 polyfill。 */
globalThis.createImageBitmap = async (blobOrFile) => {
  const buf = Buffer.from(await blobOrFile.arrayBuffer());
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) {
    throw new TypeError('not a png');
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), close() {} };
};
globalThis.OffscreenCanvas = class {
  getContext() { return { drawImage() {} }; }
  async convertToBlob() { return new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/webp' }); }
};
import {
  createProject, listProjects, getProject, patchProject, saveGraph, deleteProject, refreshStats,
  putImage, importImages, listImageAssets, getImageBlob, getThumbBlob, deleteImage, countImages,
  saveModel, listModels, getModelBytes, deleteModel,
  listAnnotations, saveAnnotation, putAnnotations, deleteAnnotation, deleteAnnotationsByImage, countAnnotations,
  getStorageInfo, toPersistenceError, errUnsupportedFormat,
} from '@persistence';
import { isAppErrorLike } from '@shared/errors';

const fail = [];
const check = (name, fn) => fn().then(() => console.log('  PASS', name)).catch((e) => { fail.push(name + ': ' + e.message); console.log('  FAIL', name, '-', e.message); });

/* ---- projectDb ---- */
let p = await createProject('  冒烟项目  ');            // 名称应被 trim
assert(!p.name.includes(' ') && p.labels.length === 1 && p.labels[0] === '目标', 'labels 初始化');
assert(p.stats.imageCount === 0 && p.graph.nodes.length === 0, 'stats/graph 初始化');
await check('saveGraph 防抖 300ms 落库', async () => {
  await saveGraph(p.id, { nodes: [{ id: 'n1', kind: 'threshold', position: { x: 0, y: 0 }, params: {} }], edges: [] });
  const t0 = Date.now();
  await saveGraph(p.id, { nodes: [], edges: [] });      // 应替换前一次挂起任务
  const dt = Date.now() - t0;
  assert(dt >= 250, '防抖窗口应≥250ms，实际 ' + dt + 'ms');
  const got = await getProject(p.id);
  assert(got.graph.nodes.length === 0, '最新 graph 获胜');
});
p = await patchProject(p.id, { name: '改名项目' });
assert(p.name === '改名项目', 'patch 合并');
const all = await listProjects();
assert(all.length === 1 && all[0].id === p.id, 'listProjects');
await check('refreshStats', async () => {
  const s = await refreshStats(p.id);
  assert(s.nodeCount === 0 && s.imageCount === 0, 'stats 重算');
});

/* ---- imageDb ---- */
function makeFile(name, type, bytes) { return new File([new Uint8Array(bytes)], name, { type }); }
// PNG 魔数头，createImageBitmap 能否解码不重要——这里用一个真 1x1 PNG
const PNG_1x1 = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
let meta;
await check('putImage 入库+缩略图+计数', async () => {
  meta = await putImage({ projectId: p.id, file: makeFile('a.png', 'image/png', PNG_1x1) });
  assert(meta.width === 1 && meta.height === 1, '解码测尺寸');
  const thumb = await getThumbBlob(meta.id);
  assert(thumb instanceof Blob && thumb.size > 0, '缩略图 blob');
  assert((await countImages(p.id)) === 1, 'countImages');
  const blob = await getImageBlob(meta.id);
  assert(blob.size === PNG_1x1.length, '原图 blob');
});
await check('putImage 拒绝错误格式', async () => {
  try {
    await putImage({ projectId: p.id, file: makeFile('x.txt', 'text/plain', [104, 105]) });
    assert.fail('应抛 UNSUPPORTED_FORMAT');
  } catch (e) {
    assert(isAppErrorLike(e) && e.code === 'UNSUPPORTED_FORMAT', '错误码=' + (e.code ?? e));
  }
});
await check('putImage 拒绝 50MB+', async () => {
  const bigBytes = new Uint8Array(50 * 1024 * 1024 + 1); // 50MB+1，校验应在写库前拒绝
  try {
    await putImage({ projectId: p.id, file: makeFile('big.png', 'image/png', bigBytes) });
    assert.fail('应抛 FILE_TOO_LARGE');
  } catch (e) {
    assert(isAppErrorLike(e) && e.code === 'FILE_TOO_LARGE', '错误码=' + (e.code ?? e));
  }
});
await check('importImages 并发+失败明细', async () => {
  const files = [makeFile('b.png', 'image/png', PNG_1x1), makeFile('c.jpg', 'image/jpeg', PNG_1x1), makeFile('d.txt', 'text/plain', [104, 105])];
  let progressCalls = 0;
  const r = await importImages(p.id, files, { onItemDone: (done, total, current) => { progressCalls++; assert(total === 3 && typeof current === 'string'); } });
  assert(r.ok.length === 2 && r.failed.length === 1, 'ok=' + r.ok.length + ' failed=' + r.failed.length);
  assert(r.failed[0].error.code === 'UNSUPPORTED_FORMAT', 'failed 明细错误码');
  assert(progressCalls === 3, 'onItemDone 每张都回调');
  assert((await listImageAssets(p.id)).length === 3, 'listImageAssets');
});
await check('AbortSignal 取消静默', async () => {
  const ctrl = new AbortController();
  ctrl.abort();
  const r = await importImages(p.id, [makeFile('e.png', 'image/png', PNG_1x1)], { signal: ctrl.signal });
  assert(r.ok.length === 0 && r.failed.length === 0, '取消后不处理，无 CANCELLED 失败记录');
});
await check('deleteImage 级联', async () => {
  const anns = [
    { id: 'ann1', projectId: p.id, imageId: meta.id, label: '目标', shape: { type: 'rect', x: 0, y: 0, w: 1, h: 1 }, createdAt: new Date().toISOString() },
    { id: 'ann2', projectId: p.id, imageId: meta.id, label: '目标', shape: { type: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }, createdAt: new Date().toISOString() },
  ];
  await putAnnotations(anns);
  assert((await listAnnotations(p.id)).length === 2, '标注已写入');
  await deleteImage(meta.id);
  assert((await listAnnotations(p.id, meta.id)).length === 0, '标注级联删除');
  assert(await getThumbBlob(meta.id) === undefined, '缩略图级联删除');
  try { await getImageBlob(meta.id); assert.fail('应抛 IMAGE_NOT_FOUND'); }
  catch (e) { assert(e.code === 'IMAGE_NOT_FOUND', '错误码=' + e.code); }
});

/* ---- modelDb ---- */
await check('modelDb 全链路', async () => {
  try {
    await saveModel(p.id, makeFile('m.pt', '', []));
    assert.fail('应拒非 onnx');
  } catch (e) { assert(e.code === 'UNSUPPORTED_FORMAT', '错误码=' + e.code); }
  const m = await saveModel(p.id, makeFile('yolo.onnx', '', [1, 2, 3, 4]));
  assert(m.fileName === 'yolo.onnx' && m.sizeBytes === 4, 'ModelMeta');
  const bytes = await getModelBytes(m.id);
  assert(bytes instanceof Uint8Array && bytes.length === 4 && bytes[0] === 1, 'getModelBytes');
  assert((await listModels(p.id)).length === 1, 'listModels');
  await deleteModel(m.id);
  assert((await listModels(p.id)).length === 0, 'deleteModel');
});

/* ---- annotationDb ---- */
await check('putAnnotations 批量+查询排序', async () => {
  const img = (await listImageAssets(p.id))[0];
  assert(img !== undefined, '需要现存图像');
  const t = new Date('2026-01-01T00:00:00Z').toISOString();
  const items = [0, 1, 2].map((i) => ({
    id: 'a' + i, projectId: p.id, imageId: img.id, label: '目标',
    shape: { type: 'rect', x: i, y: 0, w: 1, h: 1 },
    createdAt: new Date(Date.parse(t) + i * 1000).toISOString(),
  }));
  await putAnnotations(items);
  const got = await listAnnotations(p.id, img.id);
  assert(got.length === 3 && got[0].id === 'a0' && got[2].id === 'a2', 'createdAt 升序');
  assert((await countAnnotations(p.id)) === 3, 'countAnnotations');
  await deleteAnnotation('a0');
  assert((await countAnnotations(p.id)) === 2, 'deleteAnnotation');
  await deleteAnnotationsByImage(img.id);
  assert((await countAnnotations(p.id)) === 0, 'deleteAnnotationsByImage');
});

/* ---- 项目级联删除 + storageInfo ---- */
await check('deleteProject 全级联', async () => {
  const p2 = await createProject('待删项目');
  await putImage({ projectId: p2.id, file: makeFile('z.png', 'image/png', PNG_1x1) });
  await saveModel(p2.id, makeFile('n.onnx', '', [9, 9]));
  const img2 = (await listImageAssets(p2.id))[0];
  await saveAnnotation({ id: 'ann9', projectId: p2.id, imageId: img2.id, label: '目标', shape: { type: 'rect', x: 0, y: 0, w: 1, h: 1 }, createdAt: new Date().toISOString() });
  await deleteProject(p2.id);
  assert(await getProject(p2.id) === undefined, '项目本体删除');
  assert((await listImageAssets(p2.id)).length === 0, '图像级联');
  assert((await listAnnotations(p2.id)).length === 0, '标注级联');
  assert((await listModels(p2.id)).length === 0, '模型级联');
  assert(await getThumbBlob(img2.id) === undefined, '缩略图级联');
});
await check('getStorageInfo 兜底', async () => {
  const info = await getStorageInfo();
  assert(typeof info.usage === 'number' && typeof info.quota === 'number', '返回形状');
});
await check('toPersistenceError 映射', async () => {
  const q = toPersistenceError(Object.assign(new Error('x'), { name: 'QuotaExceededError' }));
  assert(q.code === 'QUOTA_EXCEEDED', '配额映射');
  const s = toPersistenceError(new Error('y'));
  assert(s.code === 'STORAGE_UNAVAILABLE', '存储兜底映射');
});

console.log(fail.length === 0 ? '\\nALL PASS' : '\\nFAILED: ' + fail.length);
process.exit(fail.length === 0 ? 0 : 1);
`;

writeFileSync(resolve(tmpDir, 'smoke.test.ts'), smoke, 'utf8');
writeFileSync(
  resolve(tmpDir, 'tsconfig.json'),
  JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'bundler',
        strict: true,
        skipLibCheck: true,
        types: ['node'],
        lib: ['ES2022', 'DOM', 'DOM.Iterable'],
        paths: {
          '@persistence': ['./vendor-src/persistence/index.ts'],
          '@shared/*': ['./vendor-src/shared/*'],
        },
        baseUrl: '.',
      },
      include: ['smoke.test.ts'],
    },
    null,
    2,
  ),
  'utf8',
);

const run = spawnSync('npx', ['tsx', 'smoke.test.ts'], {
  cwd: tmpDir,
  stdio: 'inherit',
  encoding: 'utf8',
  shell: process.platform === 'win32',
});

rmSync(tmpDir, { recursive: true, force: true });
process.exit(run.status ?? 1);
