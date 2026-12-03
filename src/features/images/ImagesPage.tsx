/**
 * ImagesPage —— 图像源管理页（T10 + T-SRC-04 两级导航；v1.3 i18n）。
 * 左栏 SourceList（源 CRUD / 选中 / 派生计数），右栏 UploadZone → 进度条 →
 * ThumbGrid（按当前源派生过滤）→ Lightbox（大图预览删除）。
 * 当前项目唯一权威为 projectStore.currentId；项目切换由 selectProject 唯一联动载入，
 * 本页不再读取项目偏好键，也不重复触发 loadForProject。
 * 图片列表保持项目级全量，源过滤只在 UI 派生层完成（UC-03 老路径不阻断）。
 */
import { useCallback, useMemo, useState } from 'react';
import { Box, LinearProgress, Paper, Typography } from '@mui/material';
import PhotoLibraryOutlined from '@mui/icons-material/PhotoLibraryOutlined';
import EmptyState from '@shared/components/EmptyState';
import type { ImageId, ImageSource } from '@shared/types';
import { useTranslation } from '@shared/i18n';
import { useProjectStore } from '../projects/useProjectStore';
import UploadZone from './UploadZone';
import ThumbGrid from './ThumbGrid';
import Lightbox from './Lightbox';
import SourceList from './SourceList';
import SourceDialog from './SourceDialog';
import type { SourceDialogMode } from './SourceDialog';
import { useImageStore } from './useImageStore';
import { useSourceStore } from './useSourceStore';

/**
 * ImagesPage：图像导入 / 网格浏览 / 大图预览与删除。
 * 路由 /images（router.tsx 已挂），无后端纯本地。
 */
export default function ImagesPage(): JSX.Element {
  const images = useImageStore((s) => s.images);
  const status = useImageStore((s) => s.status);
  const upload = useImageStore((s) => s.upload);
  const selectedId = useImageStore((s) => s.selectedId);
  const selectImage = useImageStore((s) => s.selectImage);
  const removeImage = useImageStore((s) => s.removeImage);
  const currentId = useProjectStore((s) => s.currentId);
  const sources = useSourceStore((s) => s.sources);
  const sourceStatus = useSourceStore((s) => s.status);
  const currentSourceId = useSourceStore((s) => s.currentSourceId);
  const { t } = useTranslation();

  // 灯箱开关：选中非空即开（与网格选中态共享，从网格点开/关闭后保留选中）
  const [lightboxOpen, setLightboxOpen] = useState(false);
  // 源 CRUD 对话框：create 或 rename 当前项；关闭即置 null。
  const [dialog, setDialog] = useState<{ mode: SourceDialogMode; source?: ImageSource } | null>(null);

  // 仅 UI 派生过滤：images 仍是项目级全量；未显式选源（store 尚未载入）时展示全部，兼容老路径。
  const visibleImages = useMemo(
    () => (currentSourceId === null ? images : images.filter((img) => img.sourceId === currentSourceId)),
    [images, currentSourceId],
  );

  // 灯箱导航：在当前可见列表（createdAt 降序）上前后移动，到头禁用
  const currentIndex = selectedId === null ? -1 : visibleImages.findIndex((img) => img.id === selectedId);
  const currentImage = currentIndex >= 0 ? visibleImages[currentIndex] : undefined;

  const handleOpen = useCallback(
    (id: ImageId) => {
      selectImage(id);
      setLightboxOpen(true);
    },
    [selectImage],
  );

  const handleClose = useCallback(() => setLightboxOpen(false), []);

  const handleNavigate = useCallback(
    (delta: 1 | -1) => {
      if (currentIndex < 0) {
        return;
      }
      const next = visibleImages[currentIndex + delta];
      if (next !== undefined) {
        selectImage(next.id);
      }
    },
    [currentIndex, visibleImages, selectImage],
  );

  const handleDelete = useCallback(
    (id: ImageId) => {
      void removeImage(id).then(() => {
        // 删除的是灯箱当前图：store 已重置 selectedId，收起灯箱
        if (useImageStore.getState().selectedId === null) {
          setLightboxOpen(false);
        }
      });
    },
    [removeImage],
  );

  // 空态一：无项目（冻结文案 projects.notSelected 原样保留）。
  if (currentId === null) {
    return (
      <Box sx={{ height: '100%', overflow: 'auto', p: 3, boxSizing: 'border-box' }}>
        <Paper variant="outlined" sx={{ borderRadius: 2 }}>
          <EmptyState
            icon={PhotoLibraryOutlined}
            title={t('images.pageTitle')}
            description={t('projects.notSelected')}
          />
        </Paper>
      </Box>
    );
  }

  // 空态二：无源；空态三：项目无图；空态四：当前源无匹配图。
  const noSources = sourceStatus === 'ready' && sources.length === 0;
  const noImages = status === 'ready' && images.length === 0;
  const noMatchInSource = images.length > 0 && visibleImages.length === 0;

  return (
    <Box sx={{ height: '100%', overflow: 'auto', p: 3, boxSizing: 'border-box' }}>
      <Box sx={{ display: 'flex', gap: 2, maxWidth: 1280, mx: 'auto', alignItems: 'flex-start' }}>
        <SourceList
          images={images}
          onCreate={() => setDialog({ mode: 'create' })}
          onRename={(source) => setDialog({ mode: 'rename', source })}
        />
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1, minWidth: 0 }}>
          <UploadZone sourceId={currentSourceId ?? undefined} />
          {upload !== null && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <LinearProgress
                variant="determinate"
                value={upload.total === 0 ? 0 : (upload.done / upload.total) * 100}
              />
              <Typography variant="caption" color="text.secondary">
                {t('images.uploadProgress', { done: upload.done, total: upload.total })}
                {upload.failed > 0 ? t('images.uploadFailedCount', { count: upload.failed }) : ''}
              </Typography>
            </Box>
          )}
          {noSources ? (
            <Paper variant="outlined" sx={{ borderRadius: 2 }}>
              {/* 新建入口由左侧 SourceList 单一提供，避免同名按钮造成 getByRole 歧义 */}
              <EmptyState
                icon={PhotoLibraryOutlined}
                title={t('sources.emptyTitle')}
                description={t('sources.emptyHint')}
              />
            </Paper>
          ) : noImages ? (
            <Paper variant="outlined" sx={{ borderRadius: 2 }}>
              <EmptyState
                icon={PhotoLibraryOutlined}
                title={t('images.emptyTitle')}
                description={t('images.emptyHint')}
              />
            </Paper>
          ) : noMatchInSource ? (
            <Paper variant="outlined" sx={{ borderRadius: 2 }}>
              <EmptyState
                icon={PhotoLibraryOutlined}
                title={t('sources.sourceImagesEmpty')}
                description={t('images.emptyHint')}
              />
            </Paper>
          ) : (
            <ThumbGrid
              images={visibleImages}
              selectedId={selectedId}
              onOpen={handleOpen}
              onDelete={handleDelete}
            />
          )}
        </Box>
      </Box>
      <Lightbox
        image={currentImage ?? null}
        open={lightboxOpen && currentImage !== undefined}
        onClose={handleClose}
        onNavigate={handleNavigate}
        onDelete={handleDelete}
        hasPrev={currentIndex > 0}
        hasNext={currentIndex >= 0 && currentIndex < visibleImages.length - 1}
      />
      <SourceDialog
        open={dialog !== null}
        mode={dialog?.mode ?? 'create'}
        source={dialog?.source}
        onClose={() => setDialog(null)}
      />
    </Box>
  );
}
