/**
 * Lightbox —— 大图预览对话框（T10；v1.2 i18n + 暗色适配）。
 * Dialog 全屏态展示选中图像原图 objectURL（卸载/换图 revoke，防 Blob 泄漏），
 * 底部元信息条 + 删除按钮（走 store.removeImage，内含 uiStore.confirm 二次确认），
 * 相邻图前后切换（无环：到头禁用）。
 * 灯箱底为观图区（非界面表面）：双主题固定深底（01 §6.8 图像不随主题变色的同一逻辑）。
 */
import { useEffect, useState } from 'react';
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogContent,
  IconButton,
  Stack,
  Typography,
} from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CloseIcon from '@mui/icons-material/Close';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { formatBytes } from '@shared/utils/format';
import type { ImageAssetMeta, ImageId } from '@shared/types';
import { useImageStore } from './useImageStore';
import { useTranslation } from '@shared/i18n';

export interface LightboxProps {
  /** 展示的图像元数据 */
  image: ImageAssetMeta | null;
  /** 是否打开 */
  open: boolean;
  /** 关闭对话框 */
  onClose: () => void;
  /** 切换到相邻图像（delta=+1 下一张 / -1 上一张） */
  onNavigate: (delta: 1 | -1) => void;
  /** 删除请求（父级经 store.removeImage 二次确认；删除后父级负责关闭） */
  onDelete: (id: ImageId) => void;
  /** 是否存在上一张/下一张（导航按钮禁用态） */
  hasPrev: boolean;
  hasNext: boolean;
}

/** 观图区悬浮按钮底（半透明黑罩，明暗主题通用：保证任意图像上可读）。 */
const FLOAT_ON_IMAGE_BG = 'rgba(0,0,0,0.4)';

/**
 * Lightbox：原图 URL 惰性加载，仅在 open 且 image 就绪时请求。
 * Esc/背板点击关闭由 Dialog 自带；左右切换走受控回调。
 */
export default function Lightbox({
  image,
  open,
  onClose,
  onNavigate,
  onDelete,
  hasPrev,
  hasNext,
}: LightboxProps): JSX.Element {
  const loadOriginalUrl = useImageStore((s) => s.loadOriginalUrl);
  const [url, setUrl] = useState<string | null>(null);
  const { t } = useTranslation();

  useEffect(() => {
    if (!open || image === null) {
      setUrl(null);
      return;
    }
    let cancelled = false;
    let currentUrl: string | null = null;
    void loadOriginalUrl(image.id)
      .then((objectUrl) => {
        if (cancelled) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        currentUrl = objectUrl;
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) {
          setUrl(null);
        }
      });
    return () => {
      cancelled = true;
      if (currentUrl !== null) {
        URL.revokeObjectURL(currentUrl);
      }
    };
  }, [open, image, loadOriginalUrl]);

  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth>
      <DialogContent
        sx={{
          position: 'relative',
          p: 1,
          bgcolor: 'var(--vs-viewer-bg)', // 观图区固定深底（token，主题无关）
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '60vh',
        }}
      >
        {/* 左右导航（绝对定位悬浮） */}
        <IconButton
          onClick={() => onNavigate(-1)}
          disabled={!hasPrev}
          sx={{ position: 'absolute', left: 8, top: '50%', color: '#fff', bgcolor: FLOAT_ON_IMAGE_BG }}
          aria-label={t('images.prev')}
        >
          <ChevronLeftIcon />
        </IconButton>
        <IconButton
          onClick={() => onNavigate(1)}
          disabled={!hasNext}
          sx={{ position: 'absolute', right: 8, top: '50%', color: '#fff', bgcolor: FLOAT_ON_IMAGE_BG }}
          aria-label={t('images.next')}
        >
          <ChevronRightIcon />
        </IconButton>
        {/* 右上角关闭 */}
        <IconButton
          onClick={onClose}
          sx={{ position: 'absolute', right: 8, top: 8, color: '#fff', bgcolor: FLOAT_ON_IMAGE_BG }}
          aria-label={t('common.close')}
        >
          <CloseIcon />
        </IconButton>

        {url !== null ? (
          <Box
            component="img"
            src={url}
            alt={image?.fileName ?? ''}
            sx={{ maxWidth: '100%', maxHeight: '72vh', objectFit: 'contain' }}
          />
        ) : (
          <Typography variant="body2" sx={{ color: 'rgba(255,255,255,0.62)' }}>
            {t('images.loading')}
          </Typography>
        )}
      </DialogContent>
      {/* 元信息 + 操作条 */}
      <Stack
        direction="row"
        alignItems="center"
        spacing={1.5}
        sx={{ px: 2, py: 1.5 }}
      >
        <Typography variant="body2" sx={{ fontWeight: 600, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {image?.fileName ?? ''}
        </Typography>
        {image !== null && (
          <>
            <Chip size="small" label={`${image.width}×${image.height}`} />
            <Chip size="small" label={formatBytes(image.sizeBytes)} />
          </>
        )}
        <Box sx={{ flex: 1 }} />
        <Button
          color="error"
          startIcon={<DeleteOutlineIcon />}
          onClick={() => image !== null && onDelete(image.id)}
        >
          {t('common.delete')}
        </Button>
      </Stack>
    </Dialog>
  );
}
