/**
 * NodeCard —— React Flow 自定义节点组件（T09 画布层）。
 *
 * 职责：渲染单个工具块节点的「标题 / 运行状态 / 耗时 / 错误摘要 / 输入输出端口」。
 * - 标题：`nodeTitle(node)`（用户别名 > 工具块注册表中文标题 > 兜底，与面板层同一口径）；
 * - 状态徽标：idle 待运行 / running 运行中 / ok 完成 / error 失败 / cancelled 已取消；
 * - 端口：输入 'in'（普通节点唯一输入）；templateMatch 额外输入 'tmpl'（模板图）；
 *   输出固定 'out'（契约常量 OUTPUT_PORT_ID）。
 * - 选中态：React Flow 通过 NodeProps.selected 传入，本组件据此高亮边框。
 * - 预览入口：点击卡片上的预览缩略图 → 派发 `vs:pipeline:preview` 自定义事件，
 *   由 PipelineWorkbench 监听并打开 PreviewDialog（跨层通信，不直接引用面板层组件）。
 *
 * 红线：本组件不 import 任何 OpenCV / 引擎 / 执行器实现，
 * 只读取注册表元信息（@domain/tools 的 getTool）与 store 下发的运行态快照。
 */
import { memo, useCallback } from 'react';
import { Box, Chip, Tooltip, Typography } from '@mui/material';
import { Handle, Position } from 'reactflow';
import type { NodeProps } from 'reactflow';
import { getTool } from '@domain/tools';
import { OUTPUT_PORT_ID, TEMPLATE_MATCH_TMPL_PORT } from '@shared/constants';
import { formatDuration } from '@shared/utils/format';
import type { NodeId, NodeRunState, NodeRunStatus, PipelineNode } from '@shared/types';
import type { ToolMeta } from '@shared/contracts/executor';
import { nodeTitle } from './nodeTitle';

/** 节点卡片宽度（px），与端口标签排版对齐。 */
const CARD_WIDTH = 208;

/**
 * 端口相对卡片顶部的固定像素偏移：卡片高度会随错误摘要/预览缩略图变化，
 * 用百分比定位会让 Handle 与标签一起漂移，与 React Flow 连线锚点脱节。
 * Handle 与标签共用同一常量，保证视觉位置与连线锚点始终一致。
 */
const PORT_MAIN_TOP = 76;
const PORT_TMPL_TOP = 112;

/** 普通节点输入端口 id（契约：普通节点入端口固定 'in'）。 */
const INPUT_PORT_ID = 'in';

/** 画布层派发预览请求的自定义事件名（与 PipelineWorkbench 监听保持一致）。 */
export const PREVIEW_EVENT = 'vs:pipeline:preview';

/** 预览请求事件 detail 结构。 */
interface PreviewEventDetail {
  nodeId: NodeId;
}

/** 节点运行状态 → 徽标文案与配色。 */
const STATUS_META: Record<
  NodeRunStatus,
  { label: string; color: 'default' | 'info' | 'success' | 'warning' | 'error' }
> = {
  idle: { label: '待运行', color: 'default' },
  running: { label: '运行中', color: 'info' },
  ok: { label: '完成', color: 'success' },
  error: { label: '失败', color: 'error' },
  cancelled: { label: '已取消', color: 'warning' },
};

/** NodeCard 的 data 载荷（由 FlowCanvas 从 store 派生）。 */
export interface NodeCardData {
  /** 领域节点（位置/参数/模型等）。 */
  node: PipelineNode;
  /** 运行态快照；缺省视为 idle（尚未运行）。 */
  runState?: NodeRunState;
}

/** 兜底元信息（工具块未注册时的最小可展示内容）。 */
const FALLBACK_META: ToolMeta = {
  kind: 'threshold',
  title: '未知工具块',
  category: 'traditional',
  description: '',
};

/** 安全读取工具块元信息（未注册时降级，不抛错）。 */
function readMeta(node: PipelineNode): ToolMeta {
  try {
    return getTool(node.kind).meta;
  } catch {
    return { ...FALLBACK_META, kind: node.kind };
  }
}

/** 端口标签排版（左侧输入 / 右侧输出）。 */
const portLabelSx = {
  position: 'absolute',
  fontSize: 10,
  lineHeight: 1,
  color: 'text.secondary',
  pointerEvents: 'none',
  userSelect: 'none',
} as const;

/**
 * NodeCard：React Flow 自定义节点。
 * @param data 领域节点 + 运行态快照
 * @param selected React Flow 选中态（点击节点后为 true）
 */
function NodeCardComponent({ data, selected }: NodeProps<NodeCardData>): JSX.Element {
  const { node, runState } = data;
  const meta = readMeta(node);
  const status: NodeRunStatus = runState?.status ?? 'idle';
  const statusMeta = STATUS_META[status];
  const isTemplate = node.kind === 'templateMatch';
  const title = nodeTitle(node);
  const previewUrl = runState?.previewUrl;

  /** 派发预览请求事件（由 PipelineWorkbench 打开 PreviewDialog）。 */
  const handlePreview = useCallback(
    (event: React.MouseEvent): void => {
      event.stopPropagation();
      const detail: PreviewEventDetail = { nodeId: node.id };
      window.dispatchEvent(new CustomEvent<PreviewEventDetail>(PREVIEW_EVENT, { detail }));
    },
    [node.id],
  );

  return (
    <Box
      sx={{
        width: CARD_WIDTH,
        // 空闲卡片实测约 72px：给最深的模板端口 top=112 留 20px 余量，避免被 overflow:hidden 裁切
        minHeight: 132,
        position: 'relative',
        bgcolor: 'background.paper',
        border: 1,
        borderColor: selected ? 'primary.main' : 'divider',
        borderRadius: 1.5,
        boxShadow: selected
          ? '0 0 0 2px rgba(36,86,230,0.18), 0 2px 6px rgba(16,24,40,0.12)'
          : '0 1px 3px rgba(16,24,40,0.10)',
        overflow: 'hidden',
        cursor: 'pointer',
        transition: 'border-color 120ms ease, box-shadow 120ms ease',
      }}
    >
      {/* 标题条 */}
      <Box
        sx={{
          px: 1.25,
          py: 0.75,
          bgcolor: selected ? 'rgba(36,86,230,0.08)' : 'rgba(16,24,40,0.03)',
          borderBottom: 1,
          borderColor: 'divider',
        }}
      >
        <Typography
          variant="subtitle2"
          noWrap
          title={title}
          sx={{ fontWeight: 600, pr: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}
        >
          {title}
        </Typography>
        {title !== meta.title && (
          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
            {meta.title}
          </Typography>
        )}
      </Box>

      {/* 状态行 */}
      <Box sx={{ px: 1.25, py: 0.75, display: 'flex', alignItems: 'center', gap: 0.75 }}>
        <Chip size="small" label={statusMeta.label} color={statusMeta.color} variant="outlined" />
        {runState?.durationMs !== undefined && (
          <Typography variant="caption" color="text.secondary">
            {formatDuration(runState.durationMs)}
          </Typography>
        )}
      </Box>

      {/* 错误摘要 */}
      {runState?.error !== undefined && (
        <Tooltip title={runState.error.detail ?? runState.error.message}>
          <Box sx={{ px: 1.25, pb: 0.75 }}>
            <Typography variant="caption" color="error" noWrap sx={{ display: 'block' }}>
              {runState.error.message}
            </Typography>
          </Box>
        </Tooltip>
      )}

      {/* 预览缩略图：点击放大（PreviewDialog） */}
      {previewUrl !== undefined && previewUrl.length > 0 && (
        <Box sx={{ px: 1.25, pb: 1 }}>
          <Tooltip title="点击放大预览">
            <Box
              component="img"
              src={previewUrl}
              alt={`${title} 预览`}
              onClick={handlePreview}
              sx={{
                display: 'block',
                width: '100%',
                borderRadius: 1,
                border: 1,
                borderColor: 'divider',
                cursor: 'zoom-in',
              }}
            />
          </Tooltip>
        </Box>
      )}

      {/* 输入端口：普通节点 1 个；templateMatch 2 个（in / tmpl），固定像素锚点 */}
      <Handle type="target" position={Position.Left} id={INPUT_PORT_ID} style={{ top: PORT_MAIN_TOP }} isConnectable />
      <Box sx={{ ...portLabelSx, left: 6, top: PORT_MAIN_TOP, transform: 'translateY(-140%)' }}>图像</Box>

      {isTemplate && (
        <>
          <Handle
            type="target"
            position={Position.Left}
            id={TEMPLATE_MATCH_TMPL_PORT}
            style={{ top: PORT_TMPL_TOP }}
            isConnectable
          />
          <Box sx={{ ...portLabelSx, left: 6, top: PORT_TMPL_TOP, transform: 'translateY(-140%)' }}>模板</Box>
        </>
      )}

      {/* 输出端口：固定 'out' */}
      <Handle type="source" position={Position.Right} id={OUTPUT_PORT_ID} style={{ top: PORT_MAIN_TOP }} isConnectable />
      <Box sx={{ ...portLabelSx, right: 6, top: PORT_MAIN_TOP, transform: 'translateY(-140%)' }}>输出</Box>
    </Box>
  );
}

/** NodeCard（memo 包装，避免无关重渲染）。 */
export const NodeCard = memo(NodeCardComponent);

/** React Flow nodeTypes 映射（type='custom' → NodeCard）。 */
export const nodeTypes = { custom: NodeCard };
