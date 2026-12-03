/**
 * ThumbGrid —— 缩略图网格（T10）。
 * 分页渲染（PAGE_SIZE 增量追加，滚到底部自动续页）+ IntersectionObserver 渐进加载：
 * 格子只有进入视口才向 store 请求缩略图 objectURL，万级图库不一次性解码全部 Blob。
 * 网格滚动容器即 IntersectionObserver 的 root（近视口预取一根行高，滚动不闪骨架）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Button, Grid } from '@mui/material';
import type { ImageAssetMeta, ImageId } from '@shared/types';
import ThumbCell from './ThumbCell';

export interface ThumbGridProps {
  /** 图像元数据列表（store 已按 createdAt 降序） */
  images: ImageAssetMeta[];
  /** 当前选中图像 */
  selectedId: ImageId | null;
  /** 点击格子（父级负责选中 + 打开灯箱） */
  onOpen: (id: ImageId) => void;
  /** 删除请求（父级经 store.removeImage 二次确认） */
  onDelete: (id: ImageId) => void;
}

/** 每页渲染的格子数量（首屏 24，滚动续页）。 */
const PAGE_SIZE = 24;
/** 近视口预取距离（px）：提前一根行高开始加载。 */
const ROOT_MARGIN = '240px';

/**
 * ThumbGrid：分页 + 渐进加载容器。
 * 可见性集合以 Set<string> 状态下发，避免每个格子自建 observer（万级格子时回调风暴）。
 */
export default function ThumbGrid({ images, selectedId, onOpen, onDelete }: ThumbGridProps): JSX.Element {
  const [renderCount, setRenderCount] = useState(Math.min(PAGE_SIZE, images.length));
  const [visibleIds, setVisibleIds] = useState<ReadonlySet<string>>(new Set());
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const cellRefs = useRef(new Map<string, HTMLElement>());

  // 列表变化（上传追加/删除）时收敛渲染窗口，避免撑出过多 DOM
  useEffect(() => {
    setRenderCount((prev) => Math.max(Math.min(prev, images.length), Math.min(PAGE_SIZE, images.length)));
  }, [images.length]);

  // 底部哨兵进入视口 → 续一页
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (sentinel === null) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setRenderCount((prev) => Math.min(prev + PAGE_SIZE, images.length));
        }
      },
      { root: null, rootMargin: ROOT_MARGIN },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [images.length]);

  /**
   * 当前渲染窗口的图片 id 序列。
   * 切图像源 / 换列表时 renderCount 可能不变（两个源各 1 张图时恒为 1），
   * 仅依赖 renderCount 会让新 id 的 DOM 节点从未被 observe → Skeleton 永不解除。
   */
  const idsKey = images.slice(0, renderCount).map((image) => image.id).join('|');

  // 已渲染格子的渐进可见性：单 observer 统一管理
  useEffect(() => {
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
      { root: null, rootMargin: ROOT_MARGIN },
    );
    for (const el of cellRefs.current.values()) {
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, [renderCount, idsKey]);

  /** 格子 DOM 注册（ref 回调，供 observer 集中观察）。 */
  const registerCell = useCallback((id: string, el: HTMLElement | null) => {
    if (el === null) {
      cellRefs.current.delete(id);
    } else {
      cellRefs.current.set(id, el);
    }
  }, []);

  const rendered = images.slice(0, renderCount);
  const hasMore = renderCount < images.length;

  return (
    <Box>
      <Grid container spacing={1.5}>
        {rendered.map((meta) => (
          <Grid item key={meta.id} xs={6} sm={4} md={3} lg={2}>
            {/*
             * 必须保留盒模型：display:contents 不生成 box，IntersectionObserver 不会回调，
             * visibleIds 永远为空 → 缩略图停在 Skeleton。
             */}
            <div ref={(el) => registerCell(meta.id, el)} data-image-id={meta.id}>
              <ThumbCell
                meta={meta}
                visible={visibleIds.has(meta.id)}
                selected={meta.id === selectedId}
                onClick={onOpen}
                onDelete={onDelete}
              />
            </div>
          </Grid>
        ))}
      </Grid>
      {hasMore && (
        <Box display="flex" justifyContent="center" sx={{ py: 2 }} ref={sentinelRef}>
          <Button
            variant="text"
            onClick={() => setRenderCount((prev) => Math.min(prev + PAGE_SIZE, images.length))}
          >
            加载更多（已显示 {renderCount} / {images.length}）
          </Button>
        </Box>
      )}
    </Box>
  );
}
