/**
 * pipeline.worker —— 引擎 Worker 入口（T08）。
 *
 * 职责：
 * - import '@domain/tools' 完成 8 块执行器注册（副作用，模块加载即注册）；
 * - 装配真实 EngineDeps：cv 加载（worker 内 importScripts 路径）、DL session
 *   LRU(2)（D6，key=modelId，淘汰 release）、图像经 @persistence 直读 +
 *   createImageBitmap 解码；
 * - 消息循环：EngineRequest → PipelineEngine 调用 → EngineEvent 回发；
 * - 单飞行由主线程 EngineClient 保证（新请求前必发 cancel），worker 侧仅响应。
 *
 * cv 加载进度（0~0.9 下载 + 1 就绪）经 progress 事件透传主线程（requestId='cv'）。
 */
import '@domain/tools';
import { getTool } from '@domain/tools';
import { PipelineEngine } from '../pipelineEngine';
import { loadOpenCV } from '@engine/cv/opencvLoader';
import { OnnxRunner } from '@engine/dl/onnxRunner';
import { errInvalidParams, toAppError } from '@shared/errors';
import { getImageBlob, getImageMeta, getModelBytes } from '@persistence';
import type { CvModule } from '@engine/cv/cvTypes';
import type { OnnxRunner as OnnxRunnerType } from '@engine/dl/onnxRunner';
import type { ModelId, NodeKind } from '@shared/types';
import type { EngineDeps } from '@shared/contracts/engine';
import type { NodeExecutor } from '@shared/contracts/executor';
import type { EngineEvent, EngineRequest } from './protocol';

/* ---------- DL session LRU(2)（决策 D6） ---------- */

const SESSION_CAPACITY = 2;

/** 缓存条目：runner + 模型字节（ctx.modelBytes 注入用，避免重复读 IDB）。 */
interface SessionEntry {
  modelId: ModelId;
  runner: OnnxRunnerType;
  bytes: Uint8Array;
}

/** 插入序=新鲜度序（命中即移队尾）。 */
const sessions: SessionEntry[] = [];

/** 取或创建 session；超容量释放最旧（release 幂等）。 */
async function getOrCreateSession(modelId: ModelId): Promise<{ session: OnnxRunnerType; bytes: Uint8Array }> {
  const hit = sessions.find((e) => e.modelId === modelId);
  if (hit) {
    sessions.splice(sessions.indexOf(hit), 1);
    sessions.push(hit);
    return { session: hit.runner, bytes: hit.bytes };
  }
  const bytes = await getModelBytes(modelId);
  const runner = await OnnxRunner.create(bytes);
  sessions.push({ modelId, runner, bytes });
  while (sessions.length > SESSION_CAPACITY) {
    sessions.shift()?.runner.release();
  }
  return { session: runner, bytes };
}

/** 契约形态的 loadSession（OrtSessionLike；LRU 持有 runner 引用以便统一 release）。 */
async function loadSessionContract(
  modelId: ModelId,
): Promise<{ session: NonNullable<OnnxRunnerType['rawSession']>; bytes: Uint8Array }> {
  const loaded = await getOrCreateSession(modelId);
  const raw = loaded.session.rawSession;
  if (!raw) {
    throw errInvalidParams('推理会话已被释放，请重新运行');
  }
  return { session: raw, bytes: loaded.bytes };
}

/** 释放全部 session（cancel/dispose；runner.release 幂等）。 */
function disposeSessions(): void {
  while (sessions.length > 0) {
    sessions.shift()?.runner.release();
  }
}

/* ---------- cv 进度透传（requestId='cv'） ---------- */

function postCvProgress(progress: number): void {
  const event: EngineEvent = {
    type: 'progress',
    requestId: 'cv',
    done: Math.round(progress * 100),
    total: 100,
  };
  self.postMessage(event);
}

/* ---------- EngineDeps 装配 ---------- */

const deps: EngineDeps & { disposeSessions?: () => void } = {
  loadCv: (): Promise<CvModule> => loadOpenCV(postCvProgress),
  loadSession: loadSessionContract,
  getTool: (kind: NodeKind): NodeExecutor => getTool(kind),
  loadImage: async (imageId: string) => {
    const meta = await getImageMeta(imageId);
    if (!meta) {
      throw errInvalidParams(`图像不存在：${imageId}`);
    }
    const blob = await getImageBlob(imageId);
    const bitmap = await createImageBitmap(blob);
    return { meta, bitmap };
  },
  disposeSessions,
};

/** 引擎单例。 */
const engine = new PipelineEngine(deps);

/* ---------- 消息循环 ---------- */

/** 当前运行请求的 AbortController（单飞行兜底；主线程为主控）。 */
let currentController: AbortController | null = null;

self.onmessage = (event: MessageEvent<EngineRequest>): void => {
  const req = event.data;

  // cancel：abort 当前请求并清 session（LRU 释放，下次运行重建）
  if (req.type === 'cancel') {
    currentController?.abort();
    disposeSessions();
    return;
  }

  // 兜底单飞行：新请求自动取消上一个（主线程已保证，防御双保险）
  currentController?.abort();
  const controller = new AbortController();
  currentController = controller;
  const { requestId } = req;

  const run = async (): Promise<void> => {
    try {
      if (req.type === 'runPipeline') {
        const report = await engine.runPipeline(req.graph, req.imageId, controller.signal, {
          onNodeState: (nodeId, state) => {
            const evt: EngineEvent = { type: 'nodeState', requestId, nodeId, state };
            self.postMessage(evt);
          },
          onProgress: (done, total) => {
            const evt: EngineEvent = { type: 'progress', requestId, done, total };
            self.postMessage(evt);
          },
        });
        const done: EngineEvent = { type: 'done', requestId, report };
        self.postMessage(done);
      } else {
        const result = await engine.runNode(req.graph, req.nodeId, req.imageId, {
          paramOverrides: req.paramOverrides,
          signal: controller.signal,
          hooks: {
            onNodeState: (nodeId, state) => {
              const evt: EngineEvent = { type: 'nodeState', requestId, nodeId, state };
              self.postMessage(evt);
            },
          },
        });
        // 单节点结果统一包装为 RunReport（契约 done 事件形态）
        const report: import('@shared/contracts/engine').RunReport = {
          imageId: req.imageId,
          order: [req.nodeId],
          results: { [req.nodeId]: result },
          totalDurationMs: result.durationMs,
        };
        const done: EngineEvent = { type: 'done', requestId, report };
        self.postMessage(done);
      }
    } catch (e) {
      const evt: EngineEvent = { type: 'error', requestId, error: toAppError(e) };
      self.postMessage(evt);
    } finally {
      if (currentController === controller) {
        currentController = null;
      }
    }
  };
  void run();
};
