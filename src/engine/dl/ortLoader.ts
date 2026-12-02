/**
 * ortLoader —— ORT 运行时加载与执行提供器（EP）探测（T05，契约 2.5 节）。
 * 冻结签名：detectBackend(prefer) / loadOrt()。
 * 设计要点：
 * - 懒加载：onnxruntime-web 只在首次 loadOrt() 时动态 import，首屏不加载；
 * - 幂等：模块级缓存 Promise，并发调用复用同一加载；
 * - wasmPaths 指向 ${BASE_URL}vendor/ort/（GitHub Pages 子路径兼容，SYS-01）；
 *   ORT 1.19+ 的 WebGPU EP 由 ort-wasm-simd-threaded.jsep.* 承载，无需额外配置；
 * - 所有异常一律归一化为 AppError{code:'ORT_INIT_FAILED'}。
 */
import { ORT_WASM_DIR_URL } from '@shared/constants';
import { errOrtInitFailed, toAppError } from '@shared/errors';
import type { OrtBackend } from '@shared/contracts/dl';

/** ORT 模块类型（typeof import，仅类型引用，不触发运行时加载）。 */
export type OrtModule = typeof import('onnxruntime-web');

/** WebGPU 类型（lib.dom 未含完整 GPU 声明时的最小结构）。 */
interface GpuAdapterLike {
  /** 适配器信息（部分浏览器为 null），仅用于判活。 */
  info?: unknown;
}
interface NavigatorGpuLike {
  requestAdapter(): Promise<GpuAdapterLike | null>;
}

/** 模块级单飞加载缓存；null=未加载。 */
let ortPromise: Promise<OrtModule> | null = null;

/**
 * 探测 WebGPU 可用性：navigator.gpu 存在且 requestAdapter 成功返回适配器。
 * prefer=false 时直接短路返回 'wasm'（不发探测请求）。
 */
export async function detectBackend(prefer: boolean): Promise<OrtBackend> {
  if (!prefer) {
    return 'wasm';
  }
  const gpu = (navigator as { gpu?: NavigatorGpuLike }).gpu;
  if (gpu === undefined) {
    return 'wasm';
  }
  try {
    const adapter = await gpu.requestAdapter();
    return adapter !== null ? 'webgpu' : 'wasm';
  } catch (e) {
    // 探测失败不抛错：回退 wasm 属预期路径
    return 'wasm';
  }
}

/**
 * 懒加载 ORT 运行时（幂等）：首次调用动态 import 并设置 wasmPaths；
 * wasmPaths 用 import.meta.env.BASE_URL 拼接，兼容 Pages 子路径与本地 dev。
 * 失败抛 AppError{code:'ORT_INIT_FAILED'}。
 */
export async function loadOrt(): Promise<OrtModule> {
  if (ortPromise === null) {
    ortPromise = (async () => {
      try {
        const ort = await import('onnxruntime-web');
        ort.env.wasm.wasmPaths = `${import.meta.env.BASE_URL}${ORT_WASM_DIR_URL}`;
        return ort;
      } catch (e) {
        // 失败后清空缓存，允许下一次调用重试
        ortPromise = null;
        throw errOrtInitFailed(toAppError(e).detail);
      }
    })();
  }
  return ortPromise;
}
