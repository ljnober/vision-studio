/**
 * PreviewDialog —— 节点预览放大对话框（T09 面板层；v1.2 i18n）。
 *
 * 职责：
 * - 展示指定节点的输出预览图（引擎生成的 ≤480px JPEG dataURL）+ 结构化叠加；
 * - 展示节点标题 / 运行状态 / 耗时 / 错误信息；
 * - 若该节点带表格输出（contour 的面积/周长/包围盒/质心表），用 MUI Table 呈现。
 *
 * 表格列名处理：列名取第一行对象的 key；contour 节点的列顺序按
 * `CONTOUR_TABLE_COLUMNS`（shared/constants.ts 冻结顺序）优先排列，
 * 其余列追加在后面，保证与引擎输出契约一致。
 *
 * 坐标参考系（R-03 修复）：overlay 坐标一律是**原图像素**坐标，而原图是
 * 「本次运行所用的那张图」——引擎在执行时针对该输入图生成 overlay。
 * 因此参考系必须取 `pipelineStore.runningImageId`（运行起点快照的输入图 id），
 * 再到 imageStore 的图像列表里查其 meta（width/height），
 * **不可**改用 imageStore.selectedId：运行后切换选中图像会让 viewBox 尺寸错位，
 * 叠加框整体偏移/缩放错误。
 *
 * 取不到参考图（运行前未记录 / 图像已被删除）→ 尺寸退化为 0，
 * ResultOverlay 不渲染任何叠加内容，并给出提示文案。
 */
import { useMemo } from 'react';
import {
  Box,
  Chip,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow as MuiTableRow,
  Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { useShallow } from 'zustand/react/shallow';
import { CONTOUR_TABLE_COLUMNS } from '@shared/constants';
import { MESSAGES } from '@shared/constants/messages';
import { formatDuration } from '@shared/utils/format';
import { useTranslation } from '@shared/i18n';
import type { MessageKey } from '@shared/i18n';
import type { NodeId, NodeRunStatus, TableRow } from '@shared/types';
import ResultOverlay from './ResultOverlay';
import { nodeTitle } from './nodeTitle';
import { usePipelineStore } from './usePipelineStore';
import { useImageStore } from '../images/useImageStore';

/** 节点状态 → 字典 key 映射（与 NodeCard/Toolbar 共用同一组 key）。 */
const STATUS_KEY: Record<NodeRunStatus, MessageKey> = {
  idle: 'pipeline.state.idle',
  running: 'pipeline.state.running',
  ok: 'pipeline.state.ok',
  error: 'pipeline.state.error',
  cancelled: 'pipeline.state.cancelled',
};

/** 节点状态徽标色。 */
const STATUS_COLOR: Record<NodeRunStatus, 'default' | 'info' | 'success' | 'error' | 'warning'> = {
  idle: 'default',
  running: 'info',
  ok: 'success',
  error: 'error',
  cancelled: 'warning',
};

/** 表格列名排序：contour 走冻结列序，其余按首行 key 的自然顺序。 */
function resolveColumns(rows: TableRow[], kind: string): string[] {
  if (rows.length === 0) {
    return [];
  }
  const keys = Object.keys(rows[0]);
  if (kind !== 'contour') {
    return keys;
  }
  const ordered = CONTOUR_TABLE_COLUMNS.filter((c) => keys.includes(c));
  const rest = keys.filter((k) => !ordered.includes(k));
  return [...ordered, ...rest];
}

/** 单元格值转展示文本。 */
function cellText(value: string | number | undefined): string {
  if (value === undefined) {
    return '';
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? String(value) : value.toFixed(2);
  }
  return value;
}

export interface PreviewDialogProps {
  /** 预览的节点 id；null 表示关闭对话框 */
  nodeId: NodeId | null;
  /** 关闭回调 */
  onClose: () => void;
}

/**
 * PreviewDialog：受控对话框（nodeId 为 null 时关闭）。
 * 数据全部来自 pipelineStore.states 与 imageStore，不做任何持久层访问。
 */
export default function PreviewDialog({ nodeId, onClose }: PreviewDialogProps): JSX.Element {
  const { nodes, states, runningImageId } = usePipelineStore(
    useShallow((s) => ({ nodes: s.nodes, states: s.states, runningImageId: s.runningImageId })),
  );
  const images = useImageStore((s) => s.images);
  const { t } = useTranslation();

  const node = useMemo(
    () => nodes.find((n) => n.id === nodeId) ?? null,
    [nodes, nodeId],
  );
  const state = nodeId === null ? undefined : states[nodeId];

  /**
   * 原图尺寸（overlay 坐标参考系）：取**本次运行所用图**的 meta。
   * runningImageId 在运行起点由 pipelineStore.setRunning(true) 快照自 imageStore.selectedId，
   * 因此运行后切换选中图像不会影响参考系。
   */
  const originalSize = useMemo(() => {
    if (runningImageId === null) {
      return { width: 0, height: 0 };
    }
    const meta = images.find((img) => img.id === runningImageId);
    if (meta === undefined) {
      // 参考图已被删除（或不属于当前项目列表）：参考系缺失，叠加层不渲染
      return { width: 0, height: 0 };
    }
    return { width: meta.width, height: meta.height };
  }, [images, runningImageId]);

  /** 参考系是否缺失（有 overlay 但取不到原图尺寸）。 */
  const overlayReferenceMissing =
    state?.overlay !== undefined && originalSize.width <= 0 && originalSize.height <= 0;

  const columns = useMemo(
    () => (state?.table !== undefined ? resolveColumns(state.table, node?.kind ?? '') : []),
    [state?.table, node?.kind],
  );

  const title = node === null ? MESSAGES.GRAPH_PREVIEW_DEFAULT_TITLE : nodeTitle(node);
  const status: NodeRunStatus = state?.status ?? 'idle';

  return (
    <Dialog open={nodeId !== null} onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle sx={{ py: 1.5 }}>
        <Stack direction="row" alignItems="center" spacing={1}>
          <Typography variant="h6" sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {title}
          </Typography>
          <Chip size="small" color={STATUS_COLOR[status]} label={t(STATUS_KEY[status])} />
          {state?.durationMs !== undefined && (
            <Chip size="small" variant="outlined" label={formatDuration(state.durationMs)} />
          )}
          <IconButton size="small" onClick={onClose} aria-label={t('common.close')}>
            <CloseIcon />
          </IconButton>
        </Stack>
      </DialogTitle>

      <DialogContent sx={{ p: 1.5 }}>
        <Stack spacing={2}>
          {state?.error !== undefined && (
            <Typography variant="body2" color="error">
              {state.error.message}
            </Typography>
          )}

          {/* 预览图 + 叠加层 */}
          {state?.previewUrl !== undefined && state.previewUrl.length > 0 ? (
            <Box
              sx={{
                position: 'relative',
                // inline-block：容器收缩到图片实际渲染尺寸，叠加层与图像严格重合
                display: 'inline-block',
                alignSelf: 'center',
                maxWidth: '100%',
                lineHeight: 0,
                bgcolor: 'var(--vs-viewer-bg)', // 观图区固定深底（token，主题无关）
              }}
            >
              <Box
                component="img"
                src={state.previewUrl}
                alt={t('pipeline.previewAlt', { title })}
                // 不用 objectFit：替换元素在 max-width/max-height 约束下自动保持宽高比，
                // 元素盒尺寸即图像渲染尺寸，SVG 叠加层可与之精确对齐
                sx={{ display: 'block', maxWidth: '100%', maxHeight: '58vh' }}
              />
              <ResultOverlay
                payload={state.overlay}
                originalWidth={originalSize.width}
                originalHeight={originalSize.height}
              />
            </Box>
          ) : (
            <Typography variant="body2" color="text.secondary">
              {MESSAGES.GRAPH_NO_PREVIEW}
            </Typography>
          )}

          {/* 参考系缺失提示：叠加层无法定位到原图像素坐标 */}
          {overlayReferenceMissing && (
            <Typography variant="caption" color="warning.main">
              {t('pipeline.overlayReferenceMissing')}
            </Typography>
          )}

          {/* 表格输出 */}
          {state?.table !== undefined && state.table.length > 0 && (
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                {t('pipeline.tableOutput', { count: state.table.length })}
              </Typography>
              <TableContainer sx={{ maxHeight: '32vh' }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <MuiTableRow>
                      {columns.map((c) => (
                        <TableCell key={c} sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                          {c}
                        </TableCell>
                      ))}
                    </MuiTableRow>
                  </TableHead>
                  <TableBody>
                    {state.table.map((row, i) => (
                      <MuiTableRow key={i} hover>
                        {columns.map((c) => (
                          <TableCell key={c} sx={{ whiteSpace: 'nowrap' }}>
                            {cellText(row[c])}
                          </TableCell>
                        ))}
                      </MuiTableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Box>
          )}
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
