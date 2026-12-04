/**
 * ImageGalleryStrip —— 工作台底部横向图像 gallery（播放器式批量运行的图像条）。
 *
 * 职责：
 * - 横向滚动缩略图条，数据 = 源过滤后的项目图像（口径与 RunInputSelector 一致）；
 * - 懒加载缩略图（进入视口才经 useImageStore.loadThumbUrl 取 objectURL，卸载/更换时 revoke）；
 * - 单击：仅 selectImage(id)（走 selectedId 回退路径，不写 setRunInput，避免覆盖用户显式输入）；
 * - 双击：立即单张运行该图像（controller.runImage），单击/双击以 250ms 定时器区分；
 * - 视觉指示：选中张主色边框；正在运行张着色边框；最近完成张 success 边框（渐变角标）。
 *
 * 空态：显示轻提示（不占过多高度）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Skeleton, Stack, Typography } from '@mui/material';
import BrokenImageOutlined from '@mui/icons-material/BrokenImageOutlined';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from '@shared/i18n';
import type { ImageAssetMeta, ImageId } from '@shared/types';
import { useImageStore } from '../images/useImageStore';
import { useSourceStore } from '../images/useSourceStore';
import { usePipelineStore } from './usePipelineStore';
import { useBatchRunStore } from './useBatchRunStore';
import type { BatchRunActions } from './BatchRunBar';

/** 单击/双击区分延迟（ms）：单击先挂起，窗口内无双击才生效。 */
const CLICK_RESOLVE_MS = 250;
/** 缩略图格子边长（px，正方形）。 */
const CELL_SIZE = 72;
/** 近视口预取距离（px，横向滚动条专用）。 */
const ROOT_MARGIN = '160px';

/** gallery 单元格视觉状态。 */
type CellTone = 'default' | 'selected' | 'running' | 'done';

export interface ImageGalleryStripProps {
  /** 动作入口（PipelineWorkbench 下发，双击运行消费 runImage）。 */
  actions: BatchRunActions;
}

/**
 * ImageGalleryStrip：底部横向 gallery 条（懒加载 + 单双击区分 + 运行视觉指示）。
 */
export default function ImageGalleryStrip({ actions }: ImageGalleryStripProps): JSX.Element {
  const { t } = useTranslation();
  const images = useImageStore((s) => s.images);
  const selectedId = useImageStore((s) => s.selectedId);
  const selectImage = useImageStore((s) => s.selectImage);
  const inputSourceId = usePipelineStore((s) => s.inputSourceId);
  const sourceCurrentId = useSourceStore((s) => s.currentSourceId);
  const { currentIndex, activeImageId, lastDoneImageId } = useBatchRunStore(
    useShallow((s) => ({
      currentIndex: s.currentIndex,
      activeImageId: s.activeImageId,
      lastDoneImageId: s.lastDoneImageId,
    })),
  );

  /** 源过滤口径与 RunInputSelector 一致：显式源 > sourceStore 当前源 > 不过滤。 */
  const effectiveSourceId = inputSourceId ?? sourceCurrentId;
  const galleryImages =
    effectiveSourceId === null ? images : images.filter((img) => img.sourceId === effectiveSourceId);

  /** 渐进加载可见性集合（单 observer 统一管理，避免每格自建 observer）。 */
  const [visibleIds, setVisibleIds] = useState<ReadonlySet<string>>(new Set());
  const cellRefs = useRef(new Map<string, HTMLElement>());
  const scrollRef = useRef<HTMLDivElement | null>(null);

  /** 当前渲染窗口的 id 序列：列表变化时重建 observer（同 ThumbGrid 的 idsKey 经验）。 */
  const idsKey = galleryImages.map((img) => img.id).join('|');

  // 已渲染格子的可见性观察：进入横向滚动视口才懒加载
  useEffect(() => {
    const root = scrollRef.current;
    if (root === null) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        setVisibleIds((prev) => {
          let changed = false;
          const next = new Set(prev);
          for (const entry of entries) {
            const id = (entry.target as HTMLElement).dataset.imageId;
            if (id === undefined) {
              continue;
            }
            if (entry.isIntersecting && !next.has(id)) {
              next.add(id);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      },
      { root, rootMargin: ROOT_MARGIN },
    );
    for (const el of cellRefs.current.values()) {
      observer.observe(el);
    }
    return () => {
      observer.disconnect();
    };
  }, [idsKey]);

  /** 当前批量位置在视口内自动滚随（连续运行时用户能看到推进到哪张）。 */
  useEffect(() => {
    const root = scrollRef.current;
    if (root === null || currentIndex < 0) {
      return;
    }
    const el = cellRefs.current.get(galleryImages[currentIndex]?.id ?? '');
    if (el !== undefined) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }
  }, [currentIndex, idsKey, galleryImages]);

  /** 格子 DOM 注册（ref 回调，供 observer 集中观察）。 */
  const registerCell = useCallback((id: string, el: HTMLElement | null) => {
    if (el === null) {
      cellRefs.current.delete(id);
    } else {
      cellRefs.current.set(id, el);
    }
  }, []);

  /** 单击/双击区分：单击挂起 250ms，双击取消挂起的单击并立即运行。 */
  const clickTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (clickTimer.current !== null) {
        window.clearTimeout(clickTimer.current);
      }
    },
    [],
  );
  const handleCellClick = useCallback(
    (id: ImageId) => {
      if (clickTimer.current !== null) {
        window.clearTimeout(clickTimer.current);
        clickTimer.current = null;
      }
      clickTimer.current = window.setTimeout(() => {
        clickTimer.current = null;
        selectImage(id); // 单击只换选（selectedId 回退路径），不写显式运行输入
      }, CLICK_RESOLVE_MS);
    },
    [selectImage],
  );
  const handleCellDoubleClick = useCallback(
    (id: ImageId) => {
      if (clickTimer.current !== null) {
        window.clearTimeout(clickTimer.current); // 双击：吞掉挂起中的单击
        clickTimer.current = null;
      }
      actions.runImage(id);
    },
    [actions],
  );

  /* —— 空态：轻提示，不占过多高度 —— */
  if (galleryImages.length === 0) {
    return (
      <Box
        sx={{
          borderTop: 1,
          borderColor: 'divider',
          bgcolor: 'background.paper',
          px: 1.5,
          py: 0.75,
          flexShrink: 0,
        }}
      >
        <Typography variant="caption" color="text.secondary">
          {t('pipeline.gallery.stripEmpty')}
        </Typography>
      </Box>
    );
  }

  return (
    <Box
      ref={scrollRef}
      sx={{
        borderTop: 1,
        borderColor: 'divider',
        bgcolor: 'background.paper',
        px: 1.5,
        py: 1,
        flexShrink: 0,
        overflowX: 'auto',
        overflowY: 'hidden',
      }}
    >
      <Stack direction="row" spacing={1} alignItems="center">
        <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
          {t('pipeline.gallery.stripTitle')}
        </Typography>
        {galleryImages.map((meta, index) => {
          // 视觉指示优先级：运行中 > 选中 > 最近完成 > 默认
          const tone: CellTone =
            meta.id === activeImageId
              ? 'running'
              : meta.id === selectedId || index === currentIndex
                ? 'selected'
                : meta.id === lastDoneImageId
                  ? 'done'
                  : 'default';
          return (
            <div key={meta.id} ref={(el) => registerCell(meta.id, el)} data-image-id={meta.id}>
              <GalleryCell
                meta={meta}
                visible={visibleIds.has(meta.id)}
                tone={tone}
                ariaLabel={
                  meta.id === activeImageId
                    ? t('pipeline.gallery.cellRunningAria', { name: meta.fileName })
                    : meta.id === lastDoneImageId
                      ? t('pipeline.gallery.cellDoneAria', { name: meta.fileName })
                      : t('pipeline.gallery.cellAria', { name: meta.fileName })
                }
                onClick={handleCellClick}
                onDoubleClick={handleCellDoubleClick}
              />
            </div>
          );
        })}
      </Stack>
    </Box>
  );
}

/** 格子边框色（按视觉状态取主题 token，明暗主题均正常）。 */
function cellBorderColor(tone: CellTone): string {
  switch (tone) {
    case 'running':
      return 'var(--vs-primary, #1976d2)';
    case 'selected':
      return 'var(--vs-primary, #1976d2)';
    case 'done':
      return 'var(--vs-success, #2e7d32)';
    default:
      return 'var(--vs-divider, rgba(0,0,0,0.12))';
  }
}

/** 单个 gallery 缩略图格（正方形；懒加载 + revoke 归属本组件）。 */
function GalleryCell(props: {
  meta: ImageAssetMeta;
  visible: boolean;
  tone: CellTone;
  ariaLabel: string;
  onClick: (id: ImageId) => void;
  onDoubleClick: (id: ImageId) => void;
}): JSX.Element {
  const { meta, visible, tone, ariaLabel } = props;
  const loadThumbUrl = useImageStore((s) => s.loadThumbUrl);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  // 懒加载：进入视口才请求 objectURL；卸载/URL 更换时 revoke（ThumbCell 同模式）
  useEffect(() => {
    if (!visible || failed) {
      return;
    }
    let cancelled = false;
    let currentUrl: string | null = null;
    loadThumbUrl(meta.id)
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
      component="button"
      type="button"
      aria-label={ariaLabel}
      title={meta.fileName}
      onClick={() => props.onClick(meta.id)}
      onDoubleClick={() => props.onDoubleClick(meta.id)}
      sx={{
        position: 'relative',
        width: CELL_SIZE,
        height: CELL_SIZE,
        p: 0,
        borderRadius: 1.5,
        overflow: 'hidden',
        cursor: 'pointer',
        flexShrink: 0,
        lineHeight: 0,
        bgcolor: 'action.hover',
        border: '2px solid',
        borderColor: cellBorderColor(tone),
      }}
    >
      {failed ? (
        <Box display="flex" alignItems="center" justifyContent="center" height="100%">
          <BrokenImageOutlined sx={{ color: 'text.disabled' }} fontSize="small" />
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
      {/* 状态角标：运行中/完成时左下角小圆点（rgba 渐变底，明暗主题均可读） */}
      {(tone === 'running' || tone === 'done') && (
        <Box
          sx={{
            position: 'absolute',
            left: 4,
            bottom: 4,
            width: 10,
            height: 10,
            borderRadius: '50%',
            border: '1px solid rgba(255,255,255,0.65)',
            background:
              tone === 'running'
                ? 'radial-gradient(circle, var(--vs-primary, #1976d2), rgba(0,0,0,0.35))'
                : 'radial-gradient(circle, var(--vs-success, #2e7d32), rgba(0,0,0,0.35))',
          }}
        />
      )}
    </Box>
  );
}
