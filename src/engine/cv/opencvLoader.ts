/**
 * OpenCV.js 加载器（T04 实现，签名以 shared/contracts/cv.ts 为准）。
 *
 * 流程（架构 2.4 冻结）：fetch(`${BASE_URL}vendor/opencv.js`) 流式读取 →
 * 下载进度(0~0.9) → 主线程 Blob URL 注入 script / Worker 动态 import(blobURL)
 * → wasm 运行时就绪 → progress=1 → resolve(window.cv / self.cv)。
 *
 * 产物事实（@techstark/opencv-js 4.10.0-release.1 dist/opencv.js，已取证）：
 * - 单文件构建：wasm 以 base64 data URI 内嵌（wasmBinaryFile="data:application/octet-stream..."），
 *   无独立 .wasm → 无需 Module.locateFile；
 * - UMD：浏览器挂 window.cv、worker 挂 self.cv（root.cv = factory()）；
 *   Worker 内以 ES module 导入时顶层 this 为 undefined，故需改绑根为 globalThis；
 * - 工厂尾部 `return cv(Module)` 返回的即内部 Module 对象（OpenCV 绑定全部挂其上）；
 *   其 `Module.then` 是「回调解析为自身」的 emscripten thenable，直接 resolve(cv) 会
 *   触发 Promise 无限吸收，必须去 thenable 化；就绪判定另以 calledRun 轮询兜底；
 *   注意：外层 `var Module = {}` 是独立死对象，预设全局 Module 无效（勿用）。
 */
import type { CvModule } from './cvTypes';
import type { CvLoadState } from '@shared/contracts/cv';
import { errOpenCvLoadFailed } from '@shared/errors';

/** 下载阶段进度上限（0.9~1 保留给 wasm 初始化）。 */
const DOWNLOAD_PROGRESS_MAX = 0.9;

/** Content-Length 缺失时的名义总量（当前产物约 10MB），仅用于进度估算。 */
const NOMINAL_SIZE_BYTES = 10 * 1024 * 1024;

/** wasm 初始化等待超时（ms）：超时视为加载失败，可 retryLoad。 */
const RUNTIME_TIMEOUT_MS = 60_000;

/** 全局唯一状态。 */
let state: CvLoadState = { status: 'idle', progress: 0 };

/** 已就绪的 cv 模块缓存（getCv 的数据源）。 */
let cachedCv: CvModule | null = null;

/** 订阅集合（Set 天然去重）。 */
const listeners = new Set<(s: CvLoadState) => void>();

/** 幂等加载 Promise：loading 中重复调用复用同一 Promise。 */
let loadPromise: Promise<CvModule> | null = null;

/** 已注入的 objectURL（失败/重试时释放，防内存泄漏）。 */
let injectedScriptUrl: string | null = null;

/** 广播状态快照。 */
function setState(next: CvLoadState): void {
  state = { ...next };
  const snapshot = getState();
  for (const fn of listeners) {
    fn(snapshot);
  }
}

/** 取当前状态拷贝（防止外部突变内部对象）。 */
function getState(): CvLoadState {
  return { ...state };
}

/** 容错释放 objectURL。 */
function releaseUrl(url: string | null): void {
  if (url) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* 重复释放/无权限时忽略 */
    }
  }
}

/** vendor 资源绝对地址（BASE_URL 由 Vite 注入，末尾带 /；本地 dev 为 '/'）。 */
function vendorUrl(rel: string): string {
  const base: string = import.meta.env.BASE_URL ?? '/';
  return `${base}${rel}`;
}

/**
 * 等待 wasm 运行时就绪（主线程 / classic worker / module worker 通用）。
 *
 * 关键坑（浏览器内长时间不返回的根因）：该产物的 Module 是「then 回调解析为自身」的
 * emscripten thenable，`resolve(cv)` 会让 Promise 反复吸收同一个 thenable，陷入微任务
 * 死循环而永不 settle。故就绪后先移除/遮蔽 then 再 resolve。
 * 同时用 calledRun（及部分构建的 getBuildInformation）轮询兜底，不把正确性完全押在 thenable 回调上。
 * 超时 reject（AppError{OPENCV_LOAD_FAILED}），可 retryLoad 恢复。
 */
function waitRuntimeReady(cv: CvModule, timeoutMs: number = RUNTIME_TIMEOUT_MS): Promise<CvModule> {
  return new Promise<CvModule>((resolve, reject) => {
    let settled = false;
    let poller: ReturnType<typeof setInterval> | null = null;
    const timer = setTimeout(() => {
      fail('OpenCV wasm 初始化超时');
    }, timeoutMs);

    const settle = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (poller !== null) {
        clearInterval(poller);
      }
    };
    const ok = (): void => {
      if (settled) return;
      settle();
      // 去 thenable 化：避免 Promise 对自解析 thenable 的无限吸收
      let resolved: CvModule = cv;
      try {
        delete (cv as unknown as { then?: unknown }).then;
      } catch {
        // 属性不可配置时用原型代理遮蔽 then，OpenCV 绑定经原型链仍全部可用
        const proxy = Object.create(cv) as CvModule & { then?: undefined };
        Object.defineProperty(proxy, 'then', { value: undefined, configurable: true });
        resolved = proxy;
      }
      resolve(resolved);
    };
    const fail = (msg: string): void => {
      if (settled) return;
      settle();
      reject(errOpenCvLoadFailed(msg));
    };

    /** 就绪探测：优先 getBuildInformation（若该构建提供），回退 emscripten calledRun 位。 */
    const isReady = (): boolean => {
      try {
        const probe = cv as CvModule & {
          getBuildInformation?: () => string;
          calledRun?: boolean;
        };
        if (typeof probe.getBuildInformation === 'function' && probe.getBuildInformation()) {
          return true;
        }
        return probe.calledRun === true;
      } catch {
        return false;
      }
    };

    // 快路径：运行时已初始化完成（缓存/重复加载场景）
    if (isReady()) {
      ok();
      return;
    }

    // 轮询兜底：calledRun 在 doRun() 内置位，覆盖 thenable 缺失/回调丢失的构建
    poller = setInterval(() => {
      if (isReady()) {
        ok();
      }
    }, 32);

    // emscripten thenable：wasm 就绪后回调；与轮询竞速，ok/fail 均幂等
    const thenable = cv as CvModule & { then?: (cb: (m: unknown) => void) => unknown };
    if (typeof thenable.then === 'function') {
      thenable.then(() => ok());
    }
  });
}

/** UMD 根绑定标记：ES module 顶层 this 为 undefined，需改绑 globalThis 才能挂上 cv。 */
const UMD_ROOT_MARKER = '}(this, function () {';

/**
 * 当前环境是否为 Worker。
 * 注意：module worker 中 importScripts 仍存在（typeof 为 function）但调用即抛
 * "Module scripts don't support importScripts()"，故不能用它判定 worker 类型；
 * 统一改用动态 import()，classic / module worker 均支持。
 */
function isWorkerEnv(): boolean {
  return typeof document === 'undefined' && typeof self !== 'undefined';
}

/**
 * 生成 Worker 内可动态导入的 ES module 源码：仅改写 UMD 头部根绑定，
 * wasm base64 主体与其余逻辑逐字节保持不变。
 */
function toWorkerModuleSource(source: string): string {
  if (!source.includes(UMD_ROOT_MARKER)) {
    throw errOpenCvLoadFailed('opencv.js UMD 头部结构与预期不符，无法在 Worker 中加载');
  }
  return source.replace(UMD_ROOT_MARKER, '}(globalThis, function () {');
}

/**
 * 注入脚本并等待就绪：
 * - Worker：动态 import(blobURL)（module worker 不支持 importScripts）；
 * - 主线程：<script src=blobURL> 异步注入。
 */
async function injectScriptAndWait(url: string): Promise<CvModule> {
  if (isWorkerEnv()) {
    try {
      await import(/* @vite-ignore */ url);
    } catch (e) {
      throw errOpenCvLoadFailed(
        `Worker 动态导入 opencv.js 失败：${e instanceof Error ? e.message : String(e)}`,
      );
    }
    const cv = (globalThis as unknown as { cv?: CvModule }).cv;
    if (!cv) {
      throw errOpenCvLoadFailed('Worker 导入完成但 self.cv 未挂载');
    }
    return waitRuntimeReady(cv);
  }

  return new Promise<CvModule>((resolve, reject) => {
    // 主线程：Blob URL 注入 <script>（异步执行）
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    script.onload = () => {
      const cv = (window as unknown as { cv?: CvModule }).cv;
      if (!cv) {
        reject(errOpenCvLoadFailed('脚本执行完毕但 window.cv 未挂载'));
        return;
      }
      waitRuntimeReady(cv).then(resolve, reject);
    };
    script.onerror = () => {
      reject(errOpenCvLoadFailed('vendor/opencv.js 脚本注入失败'));
    };
    document.head.appendChild(script);
  });
}

/** 流式下载 vendor 脚本文本，进度 0 → 0.9。 */
async function fetchScriptSource(
  url: string,
  onProgress?: (p: number) => void,
): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch (e) {
    throw errOpenCvLoadFailed(e instanceof Error ? e.message : 'fetch vendor/opencv.js 失败');
  }
  if (!response.ok) {
    throw errOpenCvLoadFailed(`vendor/opencv.js 拉取失败 HTTP ${response.status}`);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    // 无 ReadableStream：整包读取（无进度）
    const source = await response.text();
    onProgress?.(DOWNLOAD_PROGRESS_MAX);
    setState({ status: 'loading', progress: DOWNLOAD_PROGRESS_MAX });
    return source;
  }

  const totalHeader = Number(response.headers.get('Content-Length') ?? '0');
  const nominalTotal = totalHeader > 0 ? totalHeader : NOMINAL_SIZE_BYTES;
  const chunks: Uint8Array[] = [];
  let received = 0;
  let lastProgress = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      // 进度只增不减，封顶 0.9（0.9~1 留给 wasm 初始化）
      const ratio = Math.min(1, received / nominalTotal);
      const progress = Math.max(lastProgress, Math.min(DOWNLOAD_PROGRESS_MAX, ratio * DOWNLOAD_PROGRESS_MAX));
      if (progress > lastProgress) {
        lastProgress = progress;
        onProgress?.(progress);
        setState({ status: 'loading', progress });
      }
    }
  }

  const decoder = new TextDecoder('utf-8');
  const parts: string[] = [];
  for (const chunk of chunks) {
    parts.push(decoder.decode(chunk, { stream: true }));
  }
  parts.push(decoder.decode());
  const source = parts.join('');
  if (source.length === 0) {
    throw errOpenCvLoadFailed('vendor/opencv.js 内容为空');
  }
  return source;
}

/**
 * 幂等加载 OpenCV.js（契约签名：loadOpenCV(onProgress?)）。
 * - idle：进入 loading，流式下载（0~0.9）→ 注入 → wasm 就绪（progress=1）→ resolve；
 * - loading：复用同一 Promise（不重复下载）；
 * - ready：直接返回缓存的 cv 模块；
 * - error：拒绝上次错误（经 retryLoad() 恢复）。
 * 失败统一抛 AppError{code:'OPENCV_LOAD_FAILED'}。
 */
export function loadOpenCV(onProgress?: (p: number) => void): Promise<CvModule> {
  if (state.status === 'ready' && cachedCv) {
    return Promise.resolve(cachedCv);
  }
  if (state.status === 'loading' && loadPromise) {
    return loadPromise;
  }
  if (state.status === 'error') {
    return Promise.reject(state.error ?? errOpenCvLoadFailed('上次加载失败，请调用 retryLoad'));
  }

  const run = async (): Promise<CvModule> => {
    setState({ status: 'loading', progress: 0 });
    const source = await fetchScriptSource(vendorUrl('vendor/opencv.js'), onProgress);
    // Blob URL 注入：绕开 CSP 对远程脚本的限制，并保证与 fetch 内容一致。
    // Worker 下以 ES module 动态导入，顶层 this 为 undefined，需先改写 UMD 根绑定。
    const blobSource = isWorkerEnv() ? toWorkerModuleSource(source) : source;
    const blob = new Blob([blobSource], { type: 'text/javascript' });
    injectedScriptUrl = URL.createObjectURL(blob);
    const cv = await injectScriptAndWait(injectedScriptUrl);
    cachedCv = cv;
    setState({ status: 'ready', progress: 1 });
    onProgress?.(1);
    return cv;
  };

  loadPromise = run().catch((e: unknown) => {
    // 统一归一化为 AppError 并落 error 态；复用中的 Promise 同样结束。
    // 本模块抛出的 AppError 是普通对象（非 Error 实例），保留其 detail 便于定位真实原因。
    const detail =
      e instanceof Error
        ? e.message
        : ((e as { detail?: string; message?: string } | null)?.detail ?? '加载失败');
    const err = errOpenCvLoadFailed(detail);
    cachedCv = null;
    loadPromise = null;
    setState({ status: 'error', progress: 0, error: err });
    throw err;
  });
  return loadPromise;
}

/** 取当前 cv 模块；未就绪返回 null（契约签名）。 */
export function getCv(): CvModule | null {
  return cachedCv;
}

/** 订阅加载状态变化；返回退订函数（契约签名）。订阅时立即推送当前快照。 */
export function subscribeCvState(fn: (s: CvLoadState) => void): () => void {
  listeners.add(fn);
  fn(getState());
  return () => {
    listeners.delete(fn);
  };
}

/** 失败后重试入口：清空缓存状态重新加载（契约签名）。 */
export function retryLoad(): Promise<CvModule> {
  releaseUrl(injectedScriptUrl);
  injectedScriptUrl = null;
  cachedCv = null;
  loadPromise = null;
  state = { status: 'idle', progress: 0 };
  setState({ status: 'idle', progress: 0 });
  return loadOpenCV();
}
