/**
 * useBatchRunController —— 批量运行 driver hook（gallery 功能核心状态机）。
 *
 * 与现有运行语义完全同口径（复用 Toolbar 的约定，不另起炉灶）：
 * - 引擎单飞行：getEngineClient().runPipeline(graph, imageId, onNodeState)，新请求自动取代旧请求；
 * - 运行开始：setRunning(true) + setRunningImageId(imageId)（overlay 坐标参考系，R-03）；
 * - 代次快照：snapshotNodeGenerations(nodes)，onNodeState 回调经 isStaleNodeResult 过期丢弃（R-10）；
 * - 结束 finally：setBusy(false) + setRunning(false)；
 * - 取消：getEngineClient().cancel()（当前张被标记 cancelled 后正常结算）。
 *
 * 批量语义（任务约定）：
 * - 运行（单张）：跑完当前选中一张即回 idle；
 * - 连续运行：从当前张向后逐张，到底自动回绕第一张继续（循环播放语义），张间无人为延迟；
 * - 暂停：跑完当前张后挂起（mode=paused），「继续」按停止前方向恢复；
 * - 停止：立即 cancel 当前张并退出批量模式（mode 回 idle）；
 * - 上一张/下一张：只移动位置并 selectImage（循环回绕），不自动运行；
 * - 运行到最后：连续运行到列表最后一张停止（不回绕）；
 * - 运行到第一张：连续运行、回绕到头跑完第一张停止。
 *
 * 安全约束：
 * - 循环每次迭代重新读取 nodes/edges/images（每张跑的都是当下最新画布），store 订阅仅作守卫；
 * - 切项目（pipelineStore.projectId 变化）/ 图像 store 清空 / 画布清空 / Toolbar 侧打断运行
 *   时批量自动停止，绝不跨上下文续跑；
 * - 卸载时 cancel 在途请求并复位运行态，避免 setState after unmount。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { getEngineClient } from '@engine/EngineClient';
import { toAppError } from '@shared/errors';
import { MESSAGES } from '@shared/constants/messages';
import { useUiStore } from '@shared/stores/uiStore';
import type { ImageId, NodeId, NodeRunState } from '@shared/types';
import { usePipelineStore, isStaleNodeResult, snapshotNodeGenerations } from './usePipelineStore';
import { flattenGraph } from './subgraph';
import { useImageStore } from '../images/useImageStore';
import { useSourceStore } from '../images/useSourceStore';
import { useBatchRunStore, type BatchStopReason } from './useBatchRunStore';

/** 连续循环的防御性步数上限（每次迭代都伴随真实引擎调用，正常永远达不到）。 */
const MAX_LOOP_STEPS = 100000;

/**
 * 按当前源过滤口径（与 RunInputSelector 一致：显式源 > sourceStore 当前源 > 不过滤）
 * 派生 gallery 列表的图像 id 序列（列表顺序 = 运行顺序）。
 */
function galleryIds(): ImageId[] {
  const imgStore = useImageStore.getState();
  const effSource =
    usePipelineStore.getState().inputSourceId ?? useSourceStore.getState().currentSourceId;
  const list =
    effSource === null ? imgStore.images : imgStore.images.filter((img) => img.sourceId === effSource);
  return list.map((img) => img.id);
}

/**
 * useBatchRunController：批量运行 driver（在 PipelineWorkbench 顶层调用一次）。
 * 返回各动作入口与本地忙碌态；共享状态经 useBatchRunStore 供控制条/gallery 消费。
 */
export function useBatchRunController(): {
  /** 单张运行引擎调用期间的本地忙碌（与 pipelineStore.running 并集防重复触发）。 */
  busy: boolean;
  runSingle: () => void;
  runContinuous: () => void;
  runToEnd: () => void;
  runToFirst: () => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  prev: () => void;
  next: () => void;
  runImage: (id: ImageId) => void;
} {
  // —— 响应式订阅（仅守卫所需的三个低频切片；运行流程一律走 getState 快照） ——
  const pipelineProjectId = usePipelineStore((s) => s.projectId);
  const nodesCount = usePipelineStore((s) => s.nodes.length);
  const imagesCount = useImageStore((s) => s.images.length);
  const selectImage = useImageStore((s) => s.selectImage);
  const setRunning = usePipelineStore((s) => s.setRunning);
  const setRunningImageId = usePipelineStore((s) => s.setRunningImageId);
  const setNodeState = usePipelineStore((s) => s.setNodeState);

  /** 单张运行期间的本地忙碌态（避免 store.running 写入前按钮短暂可重复点击，同 Toolbar）。 */
  const [busy, setBusyState] = useState(false);
  const busyRef = useRef(false);
  /** 批量运行代号：stop/unmount 后旧循环不再推进（新一代循环自增取代）。 */
  const runSeq = useRef(0);

  /** busy 的统一写入口：同步 ref（异步路径守卫）与 state（按钮可用性）两份视图。 */
  const setBusy = useCallback(
    (v: boolean): void => {
      busyRef.current = v;
      setBusyState(v);
    },
    [],
  );

  /**
   * 单张运行的完整生命周期（Toolbar.handleRunPipeline 同口径）。
   * 返回 true=正常完成；false=失败/取消（调用方据此决定批量循环是否推进）。
   */
  const runOnce = useCallback(
    async (imageId: ImageId): Promise<boolean> => {
      // 每次迭代重新组装图与代次快照：跑的始终是当下最新画布（任务约定）。
      // v1.5：组装时展平子图锚点（引擎只认平铺的工具块图）。
      const snapshot = usePipelineStore.getState();
      const graph = flattenGraph({ nodes: [...snapshot.nodes], edges: [...snapshot.edges] });
      setBusy(true);
      setRunning(true);
      // 显式登记本次运行的输入图像 id（R-03 overlay 坐标参考系），与引擎实参严格一致
      setRunningImageId(imageId);
      const bsStart = useBatchRunStore.getState();
      bsStart.setActiveImageId(imageId);
      bsStart.setLastDoneImageId(null);
      // R-10：运行开始时快照各节点代次；回调到达时比对，丢弃基于旧参数的结果
      const generationSnapshot = snapshotNodeGenerations(snapshot.nodes);
      try {
        const report = await getEngineClient().runPipeline(graph, imageId, (nodeId: NodeId, state: NodeRunState) => {
          if (isStaleNodeResult(generationSnapshot, nodeId)) {
            return; // 过期结果：丢弃，不回写 store
          }
          setNodeState(nodeId, state);
        });
        // 与 Toolbar 一致：以引擎报告为准（避免闭包内 states 快照过期）
        const statuses = report.order.map((id) => report.results[id]?.status ?? 'idle');
        if (statuses.includes('cancelled')) {
          return false; // 取消：批量循环据此退出，提示由发起方负责
        }
        if (statuses.includes('error')) {
          useUiStore.getState().toast(MESSAGES.PIPELINE_INTERRUPTED, 'warning');
          return false;
        }
        useBatchRunStore.getState().setLastDoneImageId(imageId);
        return true;
      } catch (error) {
        const appError = toAppError(error);
        if (appError.code === 'CANCELLED') {
          return false;
        }
        useUiStore.getState().toast(appError.message, 'error');
        return false;
      } finally {
        /**
         * 收尾顺序约束（QA R-G1）：必须先 setRunning(false) 再 setBusy(false)。
         * 守卫②（Toolbar 侧打断侦测）在 running true→false 时检查 busyRef：
         * 若先清 busy 再翻 running，driver 自身每张跑完的瞬间会被守卫②误判为
         * 外部打断而 stop()（连续循环跑完第 1 张即退出的 P1 根因）。
         * 先翻 running 时 busyRef 仍为 true → 守卫②跳过；连续模式下一张立即
         * 重新 setRunning(true)，不存在「running=false 且 busy=false 且 mode≠idle」窗口。
         */
        setRunning(false);
        setBusy(false);
      }
    },
    [setBusy, setRunning, setRunningImageId, setNodeState],
  );

  /**
   * 连续运行循环（终点由 reason 决定；暂停=跑完当前张挂起）。
   * 退出时统一收尾：挂起 → mode=paused（保留 stopReason 供「继续」恢复）；其余 → mode=idle。
   */
  const runLoop = useCallback(
    async (startIndex: number, reason: BatchStopReason): Promise<void> => {
      const bsStart = useBatchRunStore.getState();
      bsStart.setMode('running-continuous');
      bsStart.setStopReason(reason);
      bsStart.setPauseRequested(false);
      bsStart.setStopRequested(false);
      const seq = ++runSeq.current;
      let index = startIndex;
      let paused = false;
      for (let step = 0; step < MAX_LOOP_STEPS; step += 1) {
        if (seq !== runSeq.current) {
          return; // 循环已被 stop/卸载/新一代取代：状态收尾由取代方负责
        }
        // 每次迭代重读最新 store：画布、列表（含源过滤）都取当下值
        const imgStore = useImageStore.getState();
        const pipeline = usePipelineStore.getState();
        const effSource =
          pipeline.inputSourceId ?? useSourceStore.getState().currentSourceId;
        const list =
          effSource === null
            ? imgStore.images
            : imgStore.images.filter((img) => img.sourceId === effSource);
        if (pipeline.nodes.length === 0 || list.length === 0) {
          break; // 画布或列表被清空：退出批量模式
        }
        const semantic = index % list.length; // 到底自动回绕（循环播放语义）
        const target = list[semantic];
        if (target === undefined) {
          break;
        }
        imgStore.selectImage(target.id);
        useBatchRunStore.getState().setCurrentIndex(semantic);
        const ok = await runOnce(target.id);
        if (seq !== runSeq.current) {
          return;
        }
        const bs = useBatchRunStore.getState();
        if (bs.stopRequested) {
          break; // 停止：立即退出批量模式（cancel 已由 stop 发起）
        }
        if (!ok) {
          break; // 失败或取消：不再推进下一张
        }
        // 终点判定：end=跑完列表最后一张即停（不回绕）；first=回绕到头后跑完第一张即停
        if (reason === 'end' && semantic === list.length - 1) {
          break;
        }
        if (reason === 'first' && semantic === 0 && index >= list.length) {
          break;
        }
        // 暂停：当前张已跑完，挂起等待「继续」（引擎单飞行无法中断单张执行）
        if (bs.pauseRequested) {
          paused = true;
          break;
        }
        index = semantic + 1;
      }
      if (seq !== runSeq.current) {
        return;
      }
      const bsEnd = useBatchRunStore.getState();
      bsEnd.setActiveImageId(null);
      if (paused) {
        bsEnd.setMode('paused'); // 挂起：保留 stopReason，供「继续」按原方向恢复
        bsEnd.setPauseRequested(false);
        return;
      }
      bsEnd.setMode('idle');
      bsEnd.setStopReason(null);
      bsEnd.setPauseRequested(false);
      bsEnd.setStopRequested(false);
    },
    [runOnce],
  );

  /**
   * 停止：立即 cancel 当前张并退出批量模式。
   * 自增 runSeq 使在途循环在下一个检查点直接 return（状态收尾由本函数负责，不双写）。
   */
  const stop = useCallback((): void => {
    const bs = useBatchRunStore.getState();
    if (bs.mode === 'idle') {
      return;
    }
    runSeq.current += 1;
    getEngineClient().cancel();
    bs.setActiveImageId(null);
    bs.setMode('idle');
    bs.setStopReason(null);
    bs.setPauseRequested(false);
    bs.setStopRequested(false);
    setBusy(false);
    setRunning(false);
  }, [setBusy, setRunning]);

  /**
   * 取当前应运行的一张（守卫 + 定位）；不可运行时返回 null 并 toast（不静默）。
   * 定位优先级与 Toolbar 三级口径一致：显式 inputImageId（在本列表内）
   * > imageStore.selectedId > store.currentIndex > 列表第 0 张。
   * selectedId 优先于 currentIndex：单击 gallery 换选后按播放 = 跑刚选中的那张。
   */
  const resolveTarget = useCallback((): { index: number; id: ImageId } | null => {
    const pipeline = usePipelineStore.getState();
    if (pipeline.nodes.length === 0) {
      useUiStore.getState().toast(MESSAGES.PIPELINE_EMPTY_CANVAS, 'warning');
      return null;
    }
    const ids = galleryIds();
    if (ids.length === 0) {
      useUiStore.getState().toast(MESSAGES.PIPELINE_NEED_IMAGE, 'warning');
      return null;
    }
    if (pipeline.inputImageId !== null && ids.includes(pipeline.inputImageId)) {
      return { index: ids.indexOf(pipeline.inputImageId), id: pipeline.inputImageId };
    }
    const selected = useImageStore.getState().selectedId;
    if (selected !== null && ids.includes(selected)) {
      return { index: ids.indexOf(selected), id: selected };
    }
    const stored = useBatchRunStore.getState().currentIndex;
    if (stored >= 0 && stored < ids.length) {
      return { index: stored, id: ids[stored] as ImageId };
    }
    return { index: 0, id: ids[0] as ImageId };
  }, []);

  /** 运行当前选中一张（完成后回 idle 可再次触发；Toolbar「运行整线」的单图版）。 */
  const runSingle = useCallback((): void => {
    if (busyRef.current || usePipelineStore.getState().running) {
      return;
    }
    const target = resolveTarget();
    if (target === null) {
      return;
    }
    const bs = useBatchRunStore.getState();
    bs.setMode('running-single');
    bs.setStopReason(null);
    bs.setPauseRequested(false);
    bs.setStopRequested(false);
    bs.setCurrentIndex(target.index);
    selectImage(target.id);
    void runOnce(target.id).then(() => {
      const bsEnd = useBatchRunStore.getState();
      if (bsEnd.mode === 'running-single') {
        bsEnd.setMode('idle');
        bsEnd.setActiveImageId(null);
      }
    });
  }, [resolveTarget, runOnce, selectImage]);

  /** 连续运行（循环播放语义：从当前张开始，到底自动回绕，不停止）。 */
  const runContinuous = useCallback((): void => {
    if (busyRef.current || usePipelineStore.getState().running) {
      return;
    }
    const target = resolveTarget();
    if (target === null) {
      return;
    }
    void runLoop(target.index, 'loop');
  }, [resolveTarget, runLoop]);

  /** 运行到最后：从当前张连续运行到列表最后一张停止（不回绕）。 */
  const runToEnd = useCallback((): void => {
    if (busyRef.current || usePipelineStore.getState().running) {
      return;
    }
    const target = resolveTarget();
    if (target === null) {
      return;
    }
    void runLoop(target.index, 'end');
  }, [resolveTarget, runLoop]);

  /** 运行到第一张：连续运行、回绕到列表头跑完第一张停止。 */
  const runToFirst = useCallback((): void => {
    if (busyRef.current || usePipelineStore.getState().running) {
      return;
    }
    const target = resolveTarget();
    if (target === null) {
      return;
    }
    void runLoop(target.index, 'first');
  }, [resolveTarget, runLoop]);

  /** 暂停：请求在当前张跑完后挂起（仅在连续模式有效）。 */
  const pause = useCallback((): void => {
    const bs = useBatchRunStore.getState();
    if (bs.mode === 'running-continuous') {
      bs.setPauseRequested(true);
    }
  }, []);

  /**
   * 继续：paused 挂起按停止前方向恢复（保留的 stopReason 决定终点）。
   * 暂停发生在「当前张跑完、尚未推进」的间隙，currentIndex 指向已完成的图，
   * 因此恢复起点 = currentIndex + 1（模列表长度，循环回绕），避免重跑已完成张。
   */
  const resume = useCallback((): void => {
    const bs = useBatchRunStore.getState();
    if (bs.mode !== 'paused') {
      return;
    }
    const reason: BatchStopReason = bs.stopReason ?? 'loop';
    const ids = galleryIds();
    if (ids.length === 0) {
      useUiStore.getState().toast(MESSAGES.PIPELINE_NEED_IMAGE, 'warning');
      return;
    }
    const base = bs.currentIndex >= 0 && bs.currentIndex < ids.length ? bs.currentIndex : -1;
    const startIndex = (base + 1) % ids.length;
    void runLoop(startIndex, reason);
  }, [runLoop]);

  /** 上一张：只移动位置并 selectImage（循环回绕），不自动运行。 */
  const prev = useCallback((): void => {
    const ids = galleryIds();
    if (ids.length === 0) {
      useUiStore.getState().toast(MESSAGES.PIPELINE_NEED_IMAGE, 'warning');
      return;
    }
    const bs = useBatchRunStore.getState();
    const base = bs.currentIndex >= 0 && bs.currentIndex < ids.length ? bs.currentIndex : 0;
    const target = (base - 1 + ids.length) % ids.length;
    bs.setCurrentIndex(target);
    const id = ids[target];
    if (id !== undefined) {
      selectImage(id);
    }
  }, [selectImage]);

  /** 下一张：只移动位置并 selectImage（循环回绕），不自动运行。 */
  const next = useCallback((): void => {
    const ids = galleryIds();
    if (ids.length === 0) {
      useUiStore.getState().toast(MESSAGES.PIPELINE_NEED_IMAGE, 'warning');
      return;
    }
    const bs = useBatchRunStore.getState();
    const base = bs.currentIndex >= 0 && bs.currentIndex < ids.length ? bs.currentIndex : 0;
    const target = (base + 1) % ids.length;
    bs.setCurrentIndex(target);
    const id = ids[target];
    if (id !== undefined) {
      selectImage(id);
    }
  }, [selectImage]);

  /** 双击 gallery 某格：单张运行该图像（引擎忙时忽略，与播放器单步语义一致）。 */
  const runImage = useCallback(
    (id: ImageId): void => {
      if (busyRef.current || usePipelineStore.getState().running) {
        return;
      }
      const pipeline = usePipelineStore.getState();
      if (pipeline.nodes.length === 0) {
        useUiStore.getState().toast(MESSAGES.PIPELINE_EMPTY_CANVAS, 'warning');
        return;
      }
      if (!useImageStore.getState().images.some((img) => img.id === id)) {
        return;
      }
      const bs = useBatchRunStore.getState();
      bs.setMode('running-single');
      bs.setStopReason(null);
      bs.setPauseRequested(false);
      bs.setStopRequested(false);
      const idx = galleryIds().indexOf(id);
      if (idx >= 0) {
        bs.setCurrentIndex(idx);
      }
      selectImage(id);
      void runOnce(id).then(() => {
        const bsEnd = useBatchRunStore.getState();
        if (bsEnd.mode === 'running-single') {
          bsEnd.setMode('idle');
          bsEnd.setActiveImageId(null);
        }
      });
    },
    [runOnce, selectImage],
  );

  /* —— 安全守卫（四个 effect，命中即 stop，绝不跨上下文续跑） —— */

  // ① 切项目：pipelineStore.projectId 变化即停止（loadForProject 会改写 projectId）
  const projectIdRef = useRef(pipelineProjectId);
  useEffect(() => {
    if (projectIdRef.current !== pipelineProjectId) {
      projectIdRef.current = pipelineProjectId;
      stop();
    }
  }, [pipelineProjectId, stop]);

  // ② Toolbar 侧打断：非批量路径结束运行（running true→false 且本 driver 未在跑）时同步退出
  useEffect(
    () =>
      usePipelineStore.subscribe((state, prevState) => {
        if (prevState.running && !state.running && !busyRef.current) {
          if (useBatchRunStore.getState().mode !== 'idle') {
            stop();
          }
        }
      }),
    [stop],
  );

  // ③ 图像 store 清空（imageStore.clear：切项目/删项目）即停止
  const imagesCountRef = useRef(imagesCount);
  useEffect(() => {
    if (imagesCountRef.current > 0 && imagesCount === 0) {
      stop();
    }
    imagesCountRef.current = imagesCount;
  }, [imagesCount, stop]);

  // ④ 画布清空后不再有可运行的流水线（单张运行中的场景由其自身结算处理）
  const nodesCountRef = useRef(nodesCount);
  useEffect(() => {
    if (nodesCountRef.current > 0 && nodesCount === 0) {
      const bs = useBatchRunStore.getState();
      if (bs.mode === 'running-continuous' || bs.mode === 'paused') {
        stop();
      }
    }
    nodesCountRef.current = nodesCount;
  }, [nodesCount, stop]);

  // ⑤ 卸载清理：cancel 在途请求 + 复位运行态（防 setState after unmount）
  useEffect(
    () => () => {
      runSeq.current += 1;
      getEngineClient().cancel();
      busyRef.current = false;
      const pipeline = usePipelineStore.getState();
      if (pipeline.running) {
        pipeline.setRunning(false);
      }
      const bs = useBatchRunStore.getState();
      bs.setMode('idle');
      bs.setStopReason(null);
      bs.setPauseRequested(false);
      bs.setStopRequested(false);
      bs.setActiveImageId(null);
    },
    [],
  );

  return {
    busy,
    runSingle,
    runContinuous,
    runToEnd,
    runToFirst,
    pause,
    resume,
    stop,
    prev,
    next,
    runImage,
  };
}
