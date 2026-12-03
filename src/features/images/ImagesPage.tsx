/**
 * ImagesPage —— 图像源管理页（T10，替换 T02 占位；v1.2 i18n）。
 * 组成：UploadZone（上传入口）→ 上传进度条 → ThumbGrid（分页渐进网格）→ Lightbox（大图预览删除）。
 * 挂载即按当前项目载入列表；未选项目给引导空态。
 * 本页是唯一组装层：IndexedDB 全部经 useImageStore，本文件不 import @persistence。
 */
import { useCallback, useEffect, useState } from 'react';
import { Box, LinearProgress, Paper, Typography } from '@mui/material';
import PhotoLibraryOutlined from '@mui/icons-material/PhotoLibraryOutlined';
import EmptyState from '@shared/components/EmptyState';
import type { ImageId } from '@shared/types';
import { useTranslation } from '@shared/i18n';
import { useSettingsStore } from '@shared/stores/settingsStore';
import UploadZone from './UploadZone';
import ThumbGrid from './ThumbGrid';
import Lightbox from './Lightbox';
import { useImageStore } from './useImageStore';

/**
 * ImagesPage：图像导入 / 网格浏览 / 大图预览与删除。
 * 路由 /images（router.tsx 已挂），无后端纯本地。
 */
export default function ImagesPage(): JSX.Element {
  const images = useImageStore((s) => s.images);
  const status = useImageStore((s) => s.status);
  const upload = useImageStore((s) => s.upload);
  const selectedId = useImageStore((s) => s.selectedId);
  const loadForProject = useImageStore((s) => s.loadForProject);
  const selectImage = useImageStore((s) => s.selectImage);
  const removeImage = useImageStore((s) => s.removeImage);
  const lastProjectId = useSettingsStore((s) => s.lastProjectId);
  const { t } = useTranslation();

  // 灯箱开关：选中非空即开（与网格选中态共享，从网格点开/关闭后保留选中）
  const [lightboxOpen, setLightboxOpen] = useState(false);

  // 当前项目的图像列表载入；项目切换（Sidebar/项目页 selectProject）后重挂自动跟随
  useEffect(() => {
    if (lastProjectId !== null) {
      void loadForProject(lastProjectId);
    }
  }, [lastProjectId, loadForProject]);

  // 灯箱导航：在当前列表（createdAt 降序）上前后移动，到头禁用
  const currentIndex = selectedId === null ? -1 : images.findIndex((img) => img.id === selectedId);
  const currentImage = currentIndex >= 0 ? images[currentIndex] : undefined;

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
      const next = images[currentIndex + delta];
      if (next !== undefined) {
        selectImage(next.id);
      }
    },
    [currentIndex, images, selectImage],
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

  // 未选项目：引导去项目页
  if (lastProjectId === null) {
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

  return (
    <Box sx={{ height: '100%', overflow: 'auto', p: 3, boxSizing: 'border-box' }}>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, maxWidth: 1280, mx: 'auto' }}>
        <UploadZone />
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
        {status === 'ready' && images.length === 0 ? (
          <Paper variant="outlined" sx={{ borderRadius: 2 }}>
            <EmptyState
              icon={PhotoLibraryOutlined}
              title={t('images.emptyTitle')}
              description={t('images.emptyHint')}
            />
          </Paper>
        ) : (
          images.length > 0 && (
            <ThumbGrid
              images={images}
              selectedId={selectedId}
              onOpen={handleOpen}
              onDelete={handleDelete}
            />
          )
        )}
      </Box>
      <Lightbox
        image={currentImage ?? null}
        open={lightboxOpen && currentImage !== undefined}
        onClose={handleClose}
        onNavigate={handleNavigate}
        onDelete={handleDelete}
        hasPrev={currentIndex > 0}
        hasNext={currentIndex >= 0 && currentIndex < images.length - 1}
      />
    </Box>
  );
}
