/**
 * PipelinePage —— T08 引擎冒烟页（临时实现，T09 将替换为完整画布 UI）。
 *
 * 冒烟范围（主理人验证要求）：
 * 1. 选图（取 imageStore.selectedId；无则提示先去图像源页选图/上传）；
 * 2. 一键构建示例链：滤波(gaussian) → 阈值(otsu) → 轮廓(external)；
 * 3. 整线运行（runPipeline）：节点状态/时长/预览图逐个点亮；
 * 4. 单节点运行（runNode）：目标节点沿上游链重跑；
 * 5. 取消（cancel）：运行中点击，观察节点状态转 cancelled/中止。
 *
 * 不含画布/连线/参数编辑（T09 范围）。
 */
import { useMemo, useState } from 'react';
import { Box, Button, Paper, Stack, Typography } from '@mui/material';
import AccountTreeOutlined from '@mui/icons-material/AccountTreeOutlined';
import PlayArrowOutlined from '@mui/icons-material/PlayArrowOutlined';
import StopOutlined from '@mui/icons-material/StopOutlined';
import EmptyState from '@shared/components/EmptyState';
import { useImageStore } from '../../features/images/useImageStore';
import { useProjectStore } from '../../features/projects/useProjectStore';import { getEngineClient } from '@engine/EngineClient';
import { newId } from '@shared/utils/id';
import { MESSAGES } from '@shared/constants/messages';
import { OUTPUT_PORT_ID } from '@shared/constants';
import type { NodeId, NodeRunState, PipelineGraph, PipelineNode } from '@shared/types';

/** 节点运行状态徽标色。 */
const STATUS_COLOR: Record<NodeRunState['status'], string> = {
  idle: 'text.disabled',
  running: 'warning.main',
  ok: 'success.main',
  error: 'error.main',
  cancelled: 'text.secondary',
};

/** 状态中文标签。 */
const STATUS_LABEL: Record<NodeRunState['status'], string> = {
  idle: '待运行',
  running: '运行中',
  ok: '完成',
  error: '失败',
  cancelled: '已取消',
};

/** 示例链：滤波(gaussian) → 阈值(otsu) → 轮廓(external)。 */
function buildSmokeGraph(): { graph: PipelineGraph; nodes: PipelineNode[] } {
  const n1: PipelineNode = {
    id: newId(),
    kind: 'filter',
    position: { x: 0, y: 0 },
    params: { method: 'gaussian', ksize: 5, sigma: 1.5, sigmaSpace: 1.5 },
  };
  const n2: PipelineNode = {
    id: newId(),
    kind: 'threshold',
    position: { x: 220, y: 0 },
    params: { method: 'otsu', value: 127, blockSize: 11, c: 5, invert: false },
  };
  const n3: PipelineNode = {
    id: newId(),
    kind: 'contour',
    position: { x: 440, y: 0 },
    params: { mode: 'external', minArea: 100, drawContours: true },
  };
  const graph: PipelineGraph = {
    nodes: [n1, n2, n3],
    edges: [
      { id: newId(), source: n1.id, sourcePort: OUTPUT_PORT_ID, target: n2.id, targetPort: 'in' },
      { id: newId(), source: n2.id, sourcePort: OUTPUT_PORT_ID, target: n3.id, targetPort: 'in' },
    ],
  };
  return { graph, nodes: [n1, n2, n3] };
}

/** 引擎冒烟页。 */
export default function PipelinePage(): JSX.Element {
  const selectedId = useImageStore((s) => s.selectedId);
  const currentProjectId = useProjectStore((s) => s.currentId);
  const [graph, setGraph] = useState<PipelineGraph | null>(null);
  const [nodes, setNodes] = useState<PipelineNode[]>([]);
  const [states, setStates] = useState<Record<NodeId, NodeRunState>>({});
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState<string[]>([]);

  /** 追加日志（保留最近 10 条）。 */
  const appendLog = useMemo(
    () => (line: string) => setLog((prev) => [...prev.slice(-9), line]),
    [],
  );

  /** 构建 3 节点示例链。 */
  const handleBuild = (): void => {
    const { graph: g, nodes: ns } = buildSmokeGraph();
    setGraph(g);
    setNodes(ns);
    setStates({});
    appendLog('已构建示例链：滤波 → 阈值 → 轮廓');
  };

  /** 整线运行（runPipeline）。 */
  const handleRunPipeline = async (): Promise<void> => {
    if (graph === null || selectedId === null) {
      return;
    }
    setRunning(true);
    appendLog(`整线运行开始（图像 ${selectedId.slice(0, 6)}…）`);
    try {
      const client = getEngineClient();
      const report = await client.runPipeline(graph, selectedId, (nodeId, state) => {
        setStates((prev) => ({ ...prev, [nodeId]: state }));
        appendLog(`节点 ${nodeId.slice(0, 4)}… → ${STATUS_LABEL[state.status]}`);
      });
      appendLog(`整线完成，耗时 ${(report.totalDurationMs / 1000).toFixed(1)}s`);
    } catch (e) {
      appendLog(`整线失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRunning(false);
    }
  };

  /** 单节点运行（runNode，目标=contour，含上游链重跑）。 */
  const handleRunNode = async (): Promise<void> => {
    if (graph === null || selectedId === null) {
      return;
    }
    const target = nodes.find((n) => n.kind === 'contour');
    if (!target) {
      appendLog('无轮廓节点可运行');
      return;
    }
    setRunning(true);
    appendLog(`单节点运行（轮廓 ${target.id.slice(0, 4)}…，沿上游链重跑）`);
    try {
      const client = getEngineClient();
      const result = await client.runNode(graph, target.id, selectedId, {
        onNodeState: (nodeId, state) => {
          setStates((prev) => ({ ...prev, [nodeId]: state }));
        },
      });
      appendLog(
        `单节点完成：${result.status}，${result.durationMs.toFixed(0)}ms${result.table ? `，表格 ${result.table.length} 行` : ''}`,
      );
    } catch (e) {
      appendLog(`单节点失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRunning(false);
    }
  };

  /** 取消（单飞行 cancel）。 */
  const handleCancel = (): void => {
    getEngineClient().cancel();
    appendLog('已发送取消指令');
  };

  if (currentProjectId === null || selectedId === null) {
    return (
      <Box sx={{ height: '100%', overflow: 'auto', p: 3, boxSizing: 'border-box' }}>
        <Paper variant="outlined" sx={{ borderRadius: 2 }}>
          <EmptyState
            icon={AccountTreeOutlined}
            title="工具流画布（T08 引擎冒烟）"
            description={
              currentProjectId === null
                ? '请先在「项目管理」创建并进入一个项目'
                : MESSAGES.NO_IMAGE_SELECTED + '；可在「图像源」上传或选择图像'
            }
          />
        </Paper>
      </Box>
    );
  }

  return (
    <Box sx={{ height: '100%', overflow: 'auto', p: 3, boxSizing: 'border-box' }}>
      <Paper variant="outlined" sx={{ borderRadius: 2, p: 2 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <Button variant="outlined" onClick={handleBuild} disabled={running}>
            1. 构建示例链
          </Button>
          <Button
            variant="contained"
            startIcon={<PlayArrowOutlined />}
            onClick={() => void handleRunPipeline()}
            disabled={running || graph === null}
          >
            2. 整线运行
          </Button>
          <Button variant="outlined" onClick={() => void handleRunNode()} disabled={running || graph === null}>
            3. 单节点运行（轮廓）
          </Button>
          <Button
            variant="outlined"
            color="error"
            startIcon={<StopOutlined />}
            onClick={handleCancel}
            disabled={!running}
          >
            取消
          </Button>
        </Stack>

        {nodes.length > 0 && (
          <Stack direction="row" spacing={2} sx={{ mt: 2 }} flexWrap="wrap" useFlexGap>
            {nodes.map((n) => {
              const st = states[n.id];
              const status = st?.status ?? 'idle';
              return (
                <Paper key={n.id} variant="outlined" sx={{ p: 1.5, minWidth: 220 }}>
                  <Typography variant="subtitle2">{n.kind}</Typography>
                  <Typography variant="caption" sx={{ color: STATUS_COLOR[status] }}>
                    {STATUS_LABEL[status]}
                    {st?.durationMs !== undefined ? ` · ${st.durationMs.toFixed(0)}ms` : ''}
                  </Typography>
                  {st?.error !== undefined && (
                    <Typography variant="caption" color="error" display="block">
                      {st.error.message}
                    </Typography>
                  )}
                  {st?.previewUrl !== undefined && (
                    <Box
                      component="img"
                      src={st.previewUrl}
                      alt={`${n.kind} 预览`}
                      sx={{ mt: 1, width: '100%', borderRadius: 1, display: 'block' }}
                    />
                  )}
                  {st?.table !== undefined && (
                    <Typography variant="caption" color="text.secondary" display="block">
                      表格 {st.table.length} 行
                    </Typography>
                  )}
                </Paper>
              );
            })}
          </Stack>
        )}

        {log.length > 0 && (
          <Box component="pre" sx={{ mt: 2, fontSize: 12, color: 'text.secondary', whiteSpace: 'pre-wrap' }}>
            {log.join('\n')}
          </Box>
        )}
      </Paper>
    </Box>
  );
}
