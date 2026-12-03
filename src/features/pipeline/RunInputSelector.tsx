/**
 * RunInputSelector —— 工作台顶部「源 ▾ / 图 ▾」显式运行输入选择器（T-SRC-04）。
 *
 * 写入 pipelineStore.setRunInput(sourceId, imageId)：
 * - 选源：setRunInput(sourceId, null)（同时清空显式图，避免跨源残留）；
 * - 选图：setRunInput(sourceId, imageId)。
 * 源来自 useSourceStore.sources；图来自项目级 images 按 effectiveSourceId 派生过滤；
 * 切项目时由 pipelineStore.loadForProject / sourceStore.loadForProject 复位，本组件无本地状态。
 * 无源 / 无图给出新文案空态与「前往图像源」引导（hash 路由 #/images）。
 * aria-label 使用 pipeline.runInputSourceAria / runInputImageAria 新值，不占用 ❄ 冻结名。
 */
import { useMemo } from 'react';
import { Box, Link, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useTranslation } from '@shared/i18n';
import type { ImageSourceId } from '@shared/types';
import { useImageStore } from '../images/useImageStore';
import { useSourceStore } from '../images/useSourceStore';
import { usePipelineStore } from './usePipelineStore';

/** 空值（TextField select 用空字符串表达「未显式选择」）。 */
const NO_SELECTION = '';

/**
 * RunInputSelector：受控选择器；所有写入经 pipelineStore.setRunInput。
 */
export default function RunInputSelector(): JSX.Element {
  const sources = useSourceStore((s) => s.sources);
  const currentSourceId = useSourceStore((s) => s.currentSourceId);
  const images = useImageStore((s) => s.images);
  const inputSourceId = usePipelineStore((s) => s.inputSourceId);
  const inputImageId = usePipelineStore((s) => s.inputImageId);
  const setRunInput = usePipelineStore((s) => s.setRunInput);
  const { t } = useTranslation();

  /** 未显式选源时跟随图像源页的当前源；两者皆空时不过滤（兼容 UC-03）。 */
  const effectiveSourceId: ImageSourceId | null = inputSourceId ?? currentSourceId;

  /** 源下拉的可见值：显式源优先，否则当前源。 */
  const sourceValue = effectiveSourceId ?? NO_SELECTION;

  /** 当前源下的图片（project 级 images 派生过滤，零额外 IDB 查询）。 */
  const sourceImages = useMemo(
    () => (effectiveSourceId === null ? images : images.filter((img) => img.sourceId === effectiveSourceId)),
    [images, effectiveSourceId],
  );

  /** 图下拉可见值：显式图不在当前过滤结果里时显示「未选择」，避免 MUI 越界告警。 */
  const imageValue =
    inputImageId !== null && sourceImages.some((img) => img.id === inputImageId)
      ? inputImageId
      : NO_SELECTION;

  /** 无源 / 无图时的引导（hash 路由）。 */
  const goToSourcesHint = sources.length === 0 ? t('pipeline.noSourcesHint') : t('pipeline.noImagesInSource');
  const showHint = sources.length === 0 || (sources.length > 0 && sourceImages.length === 0);

  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
      <TextField
        select
        size="small"
        value={sourceValue}
        onChange={(event) => {
          const value = event.target.value;
          setRunInput(value === NO_SELECTION ? null : value, null);
        }}
        SelectProps={{
          displayEmpty: true,
          inputProps: { 'aria-label': t('pipeline.runInputSourceAria') },
        }}
        sx={{ minWidth: 168 }}
      >
        <MenuItem value={NO_SELECTION}>{t('pipeline.runInputSourceAria')}</MenuItem>
        {sources.map((source) => (
          <MenuItem key={source.id} value={source.id}>
            {source.name}
          </MenuItem>
        ))}
      </TextField>

      <TextField
        select
        size="small"
        value={imageValue}
        onChange={(event) => {
          const value = event.target.value;
          setRunInput(effectiveSourceId, value === NO_SELECTION ? null : value);
        }}
        SelectProps={{
          displayEmpty: true,
          inputProps: { 'aria-label': t('pipeline.runInputImageAria') },
        }}
        sx={{ minWidth: 168, maxWidth: 260 }}
      >
        <MenuItem value={NO_SELECTION}>{t('pipeline.runInputImageAria')}</MenuItem>
        {sourceImages.map((image) => (
          <MenuItem key={image.id} value={image.id}>
            {image.fileName}
          </MenuItem>
        ))}
      </TextField>

      {showHint && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <Typography variant="caption" color="text.secondary">
            {goToSourcesHint}
          </Typography>
          <Link href="#/images" variant="caption" underline="hover">
            {t('pipeline.goToSources')}
          </Link>
        </Box>
      )}
    </Stack>
  );
}
