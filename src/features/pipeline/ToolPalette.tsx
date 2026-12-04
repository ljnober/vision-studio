/**
 * ToolPalette —— 左侧工具块面板（T09 画布层；v1.2 i18n + token 化）。
 *
 * 职责：按分类展示全部已注册工具块，并提供两种添加方式。
 * - 零硬编码：工具清单来自 `listTools()`（@domain/tools 注册表，import 该 barrel 即完成注册），
 *   分类由 `meta.category` 决定（traditional 传统算法 / dl 深度学习）；
 * - 拖拽添加：拖拽项 dataTransfer 写入私有 MIME（NODE_KIND_MIME），
 *   画布 onDrop 按 `screenToFlowPosition` 换算落点后调 store.addNode；
 * - 点击添加：无画布实例时（画布未挂载）回退到 store.addNode 的默认落点。
 *
 * i18n（02 §2.8 平行字典）：工具名/描述经 useToolText 解析 tools.{kind}.name/desc，
 * 缺失回退 schema 原中文；分组标题走 tools.category.*。
 *
 * 红线：组件零 IndexedDB 直触；新增节点统一经 usePipelineStore.addNode。
 */
import { useMemo } from 'react';
import { Box, Chip, Divider, Stack, Tooltip, Typography } from '@mui/material';
import AddOutlined from '@mui/icons-material/AddOutlined';
import CreateNewFolderOutlined from '@mui/icons-material/CreateNewFolderOutlined';
// 引入 domain/tools barrel 即完成 8 个工具块注册（模块加载副作用），listTools 才有内容。
import { listTools } from '@domain/tools';
import type { ToolMeta } from '@shared/contracts/executor';
import { useTranslation, useToolText } from '@shared/i18n';
import { NODE_KIND_MIME, getCanvasBridge } from './FlowCanvas';
import { createSubgraph, enterSubgraph, usePipelineStore } from './usePipelineStore';

/** 分类展示配置（顺序即展示顺序）。 */
const CATEGORY_ORDER: readonly ToolMeta['category'][] = ['traditional', 'dl'];

/** 分类 → 字典 key 映射。 */
const CATEGORY_KEY: Record<ToolMeta['category'], 'tools.category.traditional' | 'tools.category.dl'> = {
  traditional: 'tools.category.traditional',
  dl: 'tools.category.dl',
};

/** 分类说明 → 字典 key 映射。 */
const CATEGORY_HINT_KEY: Record<ToolMeta['category'], 'tools.categoryHint.traditional' | 'tools.categoryHint.dl'> = {
  traditional: 'tools.categoryHint.traditional',
  dl: 'tools.categoryHint.dl',
};

/** 兜底落点的阶梯步长（px）：画布不可用时连续添加，避免节点全部重叠。 */
const FALLBACK_STEP = 40;

/** 兜底落点计数器（模块级自增；画布未挂载时使用）。 */
let fallbackCounter = 0;

/**
 * 兜底落点：画布桥不可用时（画布未挂载）使用。
 * 采用模块级自增阶梯，避免多次回退添加时节点全部重叠于原点。
 */
function fallbackPosition(): { x: number; y: number } {
  const index = fallbackCounter % 6;
  fallbackCounter += 1;
  return { x: index * FALLBACK_STEP, y: index * FALLBACK_STEP };
}

/**
 * 拖拽刚结束时抑制随后的 click（HTML5 DnD 的固有行为：drop 之后浏览器仍会派发一次 click）。
 * 若不抑制，一次拖拽会同时触发「拖拽添加」与「点击添加」，导致节点被添加两份。
 */
let suppressClickUntil = 0;

/** 抑制点击的时间窗（ms）：略大于一次 click 事件的派发间隔。 */
const CLICK_SUPPRESS_WINDOW_MS = 400;

/** 工具块条目（可拖拽 + 可点击）。 */
function ToolItem({ meta }: { meta: ToolMeta }): JSX.Element {
  const addNode = usePipelineStore((s) => s.addNode);
  const toolText = useToolText();
  // 平行字典解析：缺失回退 schema 原中文（e2e zh 值与 schema 一致）
  const title = toolText(meta.kind, 'name', meta.title);
  const description = toolText(meta.kind, 'desc', meta.description);

  /** 点击添加：优先落在画布可视中心；画布未挂载时回退到递增阶梯落点。 */
  const handleClick = (): void => {
    if (Date.now() < suppressClickUntil) {
      // 刚完成过一次拖拽，本次 click 属拖拽的余波，忽略以免重复添加
      return;
    }
    const bridge = getCanvasBridge();
    if (bridge !== null) {
      bridge.addNodeAtCenter(meta.kind);
      return;
    }
    addNode(meta.kind, fallbackPosition());
  };

  return (
    <Tooltip title={description} placement="right">
      <Box
        draggable
        onDragStart={(event) => {
          event.dataTransfer.setData(NODE_KIND_MIME, meta.kind);
          event.dataTransfer.effectAllowed = 'move';
          // 标记「本次是拖拽」，抑制 drop 之后浏览器派发的 click
          suppressClickUntil = Date.now() + CLICK_SUPPRESS_WINDOW_MS;
        }}
        onClick={handleClick}
        sx={{
          px: 1,
          py: 0.75,
          borderRadius: 1,
          border: 1,
          borderColor: 'divider',
          bgcolor: 'background.paper',
          cursor: 'grab',
          transition: 'border-color 120ms ease, background-color 120ms ease',
          '&:hover': {
            borderColor: 'primary.main',
            bgcolor: 'var(--vs-bg-selected)',
          },
          '&:active': { cursor: 'grabbing' },
        }}
      >
        <Stack direction="row" spacing={0.5} alignItems="center">
          <Typography variant="subtitle2" noWrap sx={{ flex: 1, minWidth: 0 }}>
            {title}
          </Typography>
          <AddOutlined sx={{ fontSize: 14, color: 'text.disabled' }} />
        </Stack>
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
        >
          {description}
        </Typography>
      </Box>
    </Tooltip>
  );
}

/**
 * ToolPalette：左侧工具块面板。
 * 工具清单按 category 分组展示（组内顺序 = 注册顺序）。
 */
export default function ToolPalette(): JSX.Element {
  const tools = useMemo(() => listTools(), []);
  const { t } = useTranslation();

  /** 按分类分组（保持 CATEGORY_ORDER 指定的分类顺序）。 */
  const groups = useMemo(() => {
    const map = new Map<ToolMeta['category'], ToolMeta[]>();
    for (const meta of tools) {
      const list = map.get(meta.category) ?? [];
      list.push(meta);
      map.set(meta.category, list);
    }
    return CATEGORY_ORDER.map((category) => ({
      category,
      items: map.get(category) ?? [],
    })).filter((group) => group.items.length > 0);
  }, [tools]);

  return (
    <Stack
      sx={{
        width: 220,
        flexShrink: 0,
        borderRight: 1,
        borderColor: 'divider',
        overflowY: 'auto',
        bgcolor: 'background.paper',
      }}
      divider={<Divider flexItem />}
    >
      <Box sx={{ p: 1.5 }}>
        <Typography variant="subtitle2" sx={{ mb: 0.25 }}>
          {t('pipeline.paletteTitle')}
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          {t('pipeline.paletteHint')}
        </Typography>
        {/* v1.5：子图入口 —— 创建子图（主图层；在子图层内创建则落到当前层之上不可见，故仅在主图层展示） */}
        <Tooltip title={t('pipeline.subgraph.paletteHint')} placement="right">
          <Box
            data-testid="palette-create-subgraph"
            onClick={() => {
              const s = usePipelineStore.getState();
              if (s.activeSubgraphId !== null || s.projectId === null) {
                return;
              }
              const index = s.subgraphs.length + 1;
              const anchor = createSubgraph(t('pipeline.subgraph.defaultTitle', { index }), { x: 96, y: 96 });
              enterSubgraph(anchor.id);
            }}
            sx={{
              mt: 1,
              px: 1,
              py: 0.75,
              borderRadius: 1,
              border: 1,
              borderColor: 'divider',
              bgcolor: 'background.paper',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 0.5,
              transition: 'border-color 120ms ease, background-color 120ms ease',
              '&:hover': {
                borderColor: 'primary.main',
                bgcolor: 'var(--vs-bg-selected)',
              },
            }}
          >
            <CreateNewFolderOutlined sx={{ fontSize: 16, color: 'primary.main' }} />
            <Typography variant="subtitle2" sx={{ flex: 1, minWidth: 0 }}>
              {t('pipeline.subgraph.paletteCreate')}
            </Typography>
            <AddOutlined sx={{ fontSize: 14, color: 'text.disabled' }} />
          </Box>
        </Tooltip>
      </Box>

      {groups.length === 0 ? (
        <Box sx={{ p: 1.5 }}>
          <Typography variant="caption" color="text.disabled">
            {t('pipeline.paletteEmpty')}
          </Typography>
        </Box>
      ) : (
        groups.map((group) => (
          <Box key={group.category} sx={{ p: 1.5 }}>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
              {t(CATEGORY_KEY[group.category])}
            </Typography>
            <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mb: 1 }}>
              {t(CATEGORY_HINT_KEY[group.category])}
            </Typography>
            <Stack spacing={0.75}>
              {group.items.map((meta) => (
                <ToolItem key={meta.kind} meta={meta} />
              ))}
            </Stack>
          </Box>
        ))
      )}

      <Box sx={{ p: 1.5 }}>
        <Chip size="small" variant="outlined" label={t('common.totalTools', { count: tools.length })} />
      </Box>
    </Stack>
  );
}
