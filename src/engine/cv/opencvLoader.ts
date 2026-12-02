/**
 * OpenCV.js 加载器（T04 实现，签名以 shared/contracts/cv.ts 为准）。
 *
 * 流程（架构 2.4 冻结）：fetch(`${BASE_URL}vendor/opencv.js`) 流式读取 →
 * 下载进度(0~0.9) → Blob URL 注入 script → wasm 运行时就绪 → progress=1
 * → resolve(window.cv / self.cv)。
 *
 * 产物事实（@techstark/opencv-js 4.10.0-release.1 dist/opencv.js，已取证）：
 * - 单文件构建：wasm 以 base64 data URI 内嵌（wasmBinaryFile="data:application/octet-stream..."），
 *   无独立 .wasm → 无需 Module.locateFile；
 * - UMD：浏览器挂 window.cv、worker 挂 self.cv（root.cv = factory()）；
 * - 工厂尾部 `return cv(Module)` 返回的即内部 Module 对象（OpenCV 绑定全部挂其上），
 *   其 `Module.then` 为标准 emscripten thenable：calledRun 已置位则立即回调，
 *   否则包装既有 onRuntimeInitialized 在 wasm 就绪时回调 —— 就绪等待以此为准；
 *   注意：外层 `var Module = {}` 是独立死对象，预设全局 Module 无效（勿用）。
 */
import type { CvModule } from './cvTypes';
import type { AppError } from '@shared/types';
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
 * 等待 wasm 运行时就绪（基于产物取证的就绪判定，主线程/worker 通用）。
 * 顺序：getBuildInformation 探测（已就绪）→ emscripten thenable（cv.then）。
 * 超时 reject（AppError{OPENCV_LOAD_FAILED}），可 retryLoad 恢复。
 */
function waitRuntimeReady(cv: CvModule, timeoutMs: number = RUNTIME_TIMEOUT_MS): Promise<CvModule> {
  return new Promise<CvModule>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      fail('OpenCV wasm 初始化超时');
    }, timeoutMs);

    const ok = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(cv);
    };
    const fail = (msg: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(errOpenCvLoadFailed(msg));
    };

    // 快路径：运行时已初始化完成（缓存/重复加载场景）
    try {
      if (typeof cv.getBuildInformation === 'function' && cv.getBuildInformation()) {
        ok();
        return;
      }
    } catch {
      /* 未就绪，走 thenable */
    }

    // emscripten thenable：wasm 就绪后回调（calledRun 置位前自动包装 onRuntimeInitialized）
    const thenable = cv as CvModule & { then?: (cb: (m: unknown) => void) => unknown };
    if (typeof thenable.then === 'function') {
      thenable.then(() => ok());
    } else {
      fail('opencv.js 产物缺少 then/onRuntimeInitialized 钩子');
    }
  });
}

/** 注入脚本并等待就绪：主线程 Blob URL <script>；worker importScripts。 */
function injectScriptAndWait(url: string): Promise<CvModule> {
  return new Promise<CvModule>((resolve, reject) => {
    // worker 环境：importScripts 同步执行
    if (typeof importScripts === 'function' && typeof document === 'undefined') {
      try {
        importScripts(url);
        const cv = (self as unknown as { cv?: CvModule }).cv;
        if (!cv) {
          reject(errOpenCvLoadFailed('importScripts 执行完毕但 self.cv 未挂载'));
          return;
        }
        waitRuntimeReady(cv).then(resolve, reject);
      } catch (e) {
        reject(errOpenCvLoadFailed(e instanceof Error ? e.message : 'importScripts 失败'));
      }
      return;
    }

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
    // Blob URL 注入：绕开 CSP 对远程脚本的限制，并保证与 fetch 内容一致
    const blob = new Blob([source], { type: 'text/javascript' });
    injectedScriptUrl = URL.createObjectURL(blob);
    let cv: CvModule;
    try {
      cv = await injectScriptAndWait(injectedScriptUrl);
    } catch (e) {
      const err: AppError =
        e instanceof Error ? errOpenCvLoadFailed(e.message) : (e as AppError);
      throw err;
    }
    cachedCv = cv;
    setState({ status: 'ready', progress: 1 });
    onProgress?.(1);
    return cv;
  };

  loadPromise = run().catch((e: unknown) => {
    // 统一归一化为 AppError 并落 error 态；复用中的 Promise 同样结束
    const err = errOpenCvLoadFailed(e instanceof Error ? e.message : '加载失败');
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
