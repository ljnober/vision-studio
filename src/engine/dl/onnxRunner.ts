/**
 * OnnxRunner —— ONNX 推理会话封装（T05，契约 2.5 节）。
 * 冻结签名：OnnxRunner.create / backend / inputNames / run / release。
 * 职责边界（D6 决策）：本文件只做单 session 生命周期封装；
 * session LRU 缓存（容量 2）属 T08 引擎层，不在本文件实现。
 *
 * - create(bytes, backend?)：backend='webgpu' 创建失败时自动回退 wasm 并更新 this.backend；
 * - run(feeds)：透传 session.run，异常归一化 AppError{code:'INFER_FAILED'}；
 * - release()：幂等释放（重复调用安全）。
 */
import { detectBackend, loadOrt } from './ortLoader';
import { errInferFailed, errOrtInitFailed, toAppError } from '@shared/errors';
import type { OrtBackend, OrtTensor } from '@shared/contracts/dl';

/**
 * ORT 推理会话类型（onnxruntime-web InferenceSession）。
 * 单一来源：engine/cv/cvTypes.ts（契约 executor.ts / engine.ts 从 cvTypes 导入）。
 * 本文件按契约依赖方向从 cvTypes 再导出，保持 import('@engine/dl/onnxRunner')
 * 的既有引用路径可用且无自引用。
 */
export type { OrtSessionLike } from '../cv/cvTypes';
import type { OrtSessionLike } from '../cv/cvTypes';

/** OnnxRunner：一次持有一个 ORT InferenceSession。 */
export class OnnxRunner {
  /** 实际生效的后端（webgpu 回退后更新为 'wasm'）。 */
  readonly backend: OrtBackend;
  /** 模型输入名列表（创建 session 时快照）。 */
  readonly inputNames: readonly string[];
  /** 模型输出名列表（创建 session 时快照；T08 执行器装配消费）。 */
  readonly outputNames: readonly string[];

  private session: OrtSessionLike | null;
  private released: boolean;

  /** 底层 ORT session 只读访问（EngineDeps.loadSession 装配消费；released 后为 null）。 */
  get rawSession(): OrtSessionLike | null {
    return this.released ? null : this.session;
  }

  /** 私有构造：统一经 OnnxRunner.create 工厂创建。 */
  private constructor(session: OrtSessionLike, backend: OrtBackend) {
    this.session = session;
    this.backend = backend;
    this.inputNames = session.inputNames;
    this.outputNames = session.outputNames;
    this.released = false;
  }

  /**
   * 创建 session：静态工厂（唯一入口）。
   * backend 缺省时经 detectBackend(true) 自动探测；'webgpu' 失败自动回退 'wasm'。
   * 抛 AppError{code:'ORT_INIT_FAILED'}。
   */
  static async create(modelBytes: Uint8Array, backend?: OrtBackend): Promise<OnnxRunner> {
    const ort = await loadOrt();
    const resolved: OrtBackend = backend ?? (await detectBackend(true));

    const executionProviders: readonly string[] =
      resolved === 'webgpu' ? ['webgpu', 'wasm'] : ['wasm'];

    let session: OrtSessionLike;
    let effective: OrtBackend;
    try {
      session = await ort.InferenceSession.create(modelBytes, {
        executionProviders: [...executionProviders],
      });
      effective = resolved;
    } catch (e) {
      if (resolved !== 'webgpu') {
        // 非 WebGPU 路径失败即真失败（wasm 是兜底）
        throw errOrtInitFailed(toAppError(e).detail);
      }
      // webgpu 回退 wasm：jsep/驱动不兼容等场景
      try {
        session = await ort.InferenceSession.create(modelBytes, {
          executionProviders: ['wasm'],
        });
        effective = 'wasm';
      } catch (e2) {
        throw errOrtInitFailed(toAppError(e2).detail);
      }
    }
    return new OnnxRunner(session, effective);
  }

  /**
   * 执行推理。feeds 的键须为模型输入名（OnnxRunner.inputNames）。
   * 返回输出名 → Tensor 的记录；session 已释放或推理异常抛 AppError
   * （已释放 INFER_FAILED/其他原生异常归一化为 INFER_FAILED）。
   */
  async run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>> {
    const session = this.session;
    if (this.released || session === null) {
      throw errInferFailed('推理会话已释放，请重新加载模型');
    }
    try {
      return await session.run(feeds);
    } catch (e) {
      throw errInferFailed(toAppError(e).detail);
    }
  }

  /**
   * 释放 session：LRU 缓存淘汰/项目切换时调用；幂等（重复调用安全）。
   */
  release(): void {
    if (this.released) {
      return;
    }
    this.released = true;
    const session = this.session;
    this.session = null;
    if (session !== null) {
      try {
        void session.release();
      } catch (e) {
        // 释放失败不影响调用方（原生资源由 GC/ORT 内部兜底）
      }
    }
  }
}
