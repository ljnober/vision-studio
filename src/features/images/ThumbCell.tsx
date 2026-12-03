/**
 * ThumbCell —— 缩略图格子（T10，ThumbGrid 单元）。
 * 职责：可见时经 store 取缩略图 objectURL（缺缩略图兜底原图 URL），
 * 卸载/URL 更换时 revokeObjectURL（防止 Blob 泄漏）。
 * 渐进加载由父级 IntersectionObserver 驱动（visible 置真后才发起加载）。
 */
import { useEffect, useState } from 'react';
import { Box, Skeleton } from '@mui/material';
import BrokenImageOutlined from '@mui/icons-material/BrokenImageOutlined';
import type { ImageAssetMeta } from '@shared/types';
import { useImageStore } from './useImageStore';
import { useTranslation } from '@shared/i18n';

export interface ThumbCellProps {
  /** 图像元数据 */
  meta: ImageAssetMeta;
  /** 是否已进入视口（父级 IntersectionObserver 下发） */
  visible: boolean;
  /** 是否为当前选中项 */
  selected: boolean;
  /** 点击（选中 + 打开灯箱由父级统一处理） */
  onClick: (id: string) => void;
  /** 删除按钮回调（悬停显示） */
  onDelete: (id: string) => void;
}

/** 缩略图卡片长宽比（正方形，网格对齐）。 */
const CELL_ASPECT = '1 / 1';

/**
 * ThumbCell：visible=false 渲染骨架占位；visible=true 懒加载缩略图。
 * delete 按钮 stopPropagation，避免误触选中/打开。
 */
export default function ThumbCell({ meta, visible, selected, onClick, onDelete }: ThumbCellProps): JSX.Element {
  const loadThumbUrl = useImageStore((s) => s.loadThumbUrl);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const { t } = useTranslation();

  useEffect(() => {
    if (!visible || failed) {
      return;
    }
    let cancelled = false;
    let currentUrl: string | null = null;
    void loadThumbUrl(meta.id)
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
          setFailed(true);
        }
      });
    return () => {
      cancelled = true;
      if (currentUrl !== null) {
        URL.revokeObjectURL(currentUrl);
      }
    };
  }, [visible, failed, meta.id, loadThumbUrl]);

  return (
    <Box
      onClick={() => onClick(meta.id)}
      sx={{
        position: 'relative',
        aspectRatio: CELL_ASPECT,
        borderRadius: 1.5,
        overflow: 'hidden',
        cursor: 'pointer',
        border: (th) =>
          `2px solid ${selected ? th.palette.primary.main : th.palette.divider}`,
        bgcolor: 'action.hover',
        transition: (t) => t.transitions.create('border-color'),
        '&:hover .thumb-delete': { opacity: 1 },
        '&:hover .thumb-meta': { opacity: 1 },
      }}
    >
      {failed ? (
        <Box
          display="flex"
          alignItems="center"
          justifyContent="center"
          height="100%"
        >
          <BrokenImageOutlined sx={{ color: 'text.disabled' }} />
        </Box>
      ) : url === null ? (
        <Skeleton variant="rectangular" width="100%" height="100%" />
      ) : (
        <Box
          component="img"
          src={url}
          alt={meta.fileName}
          sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      )}
      {/* 文件名/尺寸角标：悬停浮现 */}
      <Box
        className="thumb-meta"
        sx={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          px: 1,
          py: 0.5,
          opacity: 0,
          transition: (th) => th.transitions.create('opacity'),
          background: 'linear-gradient(transparent, rgba(0,0,0,0.65))',
          color: '#fff',
          fontSize: 12,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {meta.fileName} · {meta.width}×{meta.height}
      </Box>
      {/* 删除按钮：悬停浮现 */}
      <Box
        className="thumb-delete"
        component="button"
        title={t('images.deleteImage')}
        aria-label={t('images.deleteImage')}
        onClick={(event) => {
          event.stopPropagation();
          onDelete(meta.id);
        }}
        sx={{
          position: 'absolute',
          top: 6,
          right: 6,
          width: 28,
          height: 28,
          borderRadius: '50%',
          border: 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          opacity: 0,
          transition: (th) => th.transitions.create('opacity'),
          bgcolor: 'rgba(0,0,0,0.55)',
          color: '#fff',
          '&:hover': { bgcolor: 'error.main' },
        }}
      >
        <DeleteOutlineIcon />
      </Box>
    </Box>
  );
}

/** 内联删除图标（避免整格重渲染引入的图标组件层级）。 */
function DeleteOutlineIcon(): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM8 9h8v10H8V9zm7.5-5-1-1h-5l-1 1H5v2h14V4h-3.5z" />
    </svg>
  );
}
