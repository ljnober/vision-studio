/**
 * SourceList —— 图像源页左侧源列表（T-SRC-04，v1.3 i18n）。
 *
 * 数据源：useSourceStore（源实体与当前源）+ 传入的项目级 images（按 sourceId 派生计数）。
 * 交互：选中源 / 新建源 / 重命名源 / 删除源；删除的二次确认、级联与联动清理由
 * useSourceStore.deleteSource 负责，本组件只发命令不重复确认。
 * 视觉：选中态走 --vs-bg-selected，边框/文字走 --vs-* token，无硬编码颜色。
 * 新增可访问名（新建图像源 / 重命名图像源 / 删除图像源）均不与 ❄ 冻结清单冲突。
 */
import { useMemo } from 'react';
import {
  Box,
  Button,
  Chip,
  IconButton,
  LinearProgress,
  List,
  ListItemButton,
  ListItemText,
  Paper,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import AddOutlined from '@mui/icons-material/AddOutlined';
import DeleteOutlineOutlined from '@mui/icons-material/DeleteOutlineOutlined';
import EditOutlined from '@mui/icons-material/EditOutlined';
import FolderOpenOutlined from '@mui/icons-material/FolderOpenOutlined';
import EmptyState from '@shared/components/EmptyState';
import { useTranslation } from '@shared/i18n';
import type { ImageAssetMeta, ImageSource, ImageSourceId } from '@shared/types';
import { useSourceStore } from './useSourceStore';

export interface SourceListProps {
  /** 项目级全量图片；每源图片数由本组件按 sourceId 派生，不新增 IDB 查询。 */
  images: ImageAssetMeta[];
  /** 打开新建源对话框。 */
  onCreate: () => void;
  /** 打开重命名源对话框。 */
  onRename: (source: ImageSource) => void;
}

/** 源类型 → 文案 key（camera 仅枚举预留，列表可展示但不开放创建入口）。 */
const KIND_LABEL: Record<ImageSource['kind'], 'sources.kindFolder' | 'sources.kindGallery' | 'sources.kindCamera'> = {
  folder: 'sources.kindFolder',
  gallery: 'sources.kindGallery',
  camera: 'sources.kindCamera',
};

/**
 * SourceList：源实体列表；点击某项切换当前源，操作按钮不冒泡触发选中。
 */
export default function SourceList({ images, onCreate, onRename }: SourceListProps): JSX.Element {
  const sources = useSourceStore((s) => s.sources);
  const currentSourceId = useSourceStore((s) => s.currentSourceId);
  const status = useSourceStore((s) => s.status);
  const selectSource = useSourceStore((s) => s.selectSource);
  const deleteSource = useSourceStore((s) => s.deleteSource);
  const { t } = useTranslation();

  /** 计数映射：只在项目级 images 变化时重算。 */
  const countBySource = useMemo(() => {
    const counts = new Map<ImageSourceId, number>();
    for (const image of images) {
      counts.set(image.sourceId, (counts.get(image.sourceId) ?? 0) + 1);
    }
    return counts;
  }, [images]);

  return (
    <Paper
      variant="outlined"
      sx={{
        borderRadius: 2,
        width: 280,
        flexShrink: 0,
        alignSelf: 'flex-start',
        overflow: 'hidden',
      }}
    >
      <Stack
        direction="row"
        alignItems="center"
        spacing={1}
        sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider' }}
      >
        <Typography variant="subtitle2" color="text.secondary" sx={{ flex: 1 }}>
          {t('sources.listTitle')}
        </Typography>
        <Button size="small" startIcon={<AddOutlined />} onClick={onCreate}>
          {t('sources.new')}
        </Button>
      </Stack>

      {status === 'loading' && <LinearProgress />}

      {status === 'ready' && sources.length === 0 ? (
        <EmptyState
          icon={FolderOpenOutlined}
          title={t('sources.emptyTitle')}
          description={t('sources.emptyHint')}
          actionLabel={t('sources.new')}
          onAction={onCreate}
        />
      ) : (
        <List dense disablePadding sx={{ maxHeight: 'calc(100vh - 220px)', overflowY: 'auto' }}>
          {sources.map((source) => {
            const selected = source.id === currentSourceId;
            const count = countBySource.get(source.id) ?? 0;
            return (
              <ListItemButton
                key={source.id}
                selected={selected}
                onClick={() => selectSource(source.id)}
                sx={{
                  borderLeft: 3,
                  borderColor: selected ? 'primary.main' : 'transparent',
                  bgcolor: selected ? 'var(--vs-bg-selected)' : 'transparent',
                  '&:hover': {
                    bgcolor: selected ? 'var(--vs-bg-selected-strong)' : 'var(--vs-bg-hover)',
                  },
                }}
              >
                <ListItemText
                  primary={
                    <Stack direction="row" alignItems="center" spacing={0.75}>
                      <Typography variant="body2" noWrap sx={{ maxWidth: 132 }}>
                        {source.name}
                      </Typography>
                      {source.isDefault && (
                        <Chip size="small" variant="outlined" label={t('sources.defaultBadge')} />
                      )}
                    </Stack>
                  }
                  secondary={
                    <Stack direction="row" alignItems="center" spacing={0.75}>
                      <Typography variant="caption" color="text.secondary">
                        {t(KIND_LABEL[source.kind])}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        ·
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {t('sources.count', { count })}
                      </Typography>
                    </Stack>
                  }
                />
                <Box sx={{ display: 'flex', alignItems: 'center', ml: 0.5 }}>
                  <Tooltip title={t('sources.rename')}>
                    <IconButton
                      size="small"
                      aria-label={t('sources.rename')}
                      onClick={(event) => {
                        event.stopPropagation();
                        onRename(source);
                      }}
                    >
                      <EditOutlined fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title={source.isDefault ? t('sources.defaultNotDeletable') : t('sources.delete')}>
                    <span>
                      <IconButton
                        size="small"
                        aria-label={t('sources.delete')}
                        disabled={source.isDefault}
                        onClick={(event) => {
                          event.stopPropagation();
                          void deleteSource(source.id);
                        }}
                      >
                        <DeleteOutlineOutlined fontSize="small" />
                      </IconButton>
                    </span>
                  </Tooltip>
                </Box>
              </ListItemButton>
            );
          })}
        </List>
      )}
    </Paper>
  );
}
