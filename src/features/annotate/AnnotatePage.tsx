/**
 * AnnotatePage —— 标注工作台主页面（T11，替换 T02 占位；v1.2 i18n）。
 * 布局：LabelBar（工具+类别）｜ AnnotateCanvas（画布主体）｜ 右侧栏（图像导航+标注列表+导出）。
 * 挂载时拉取图像序列；无项目/无图像分别给出引导空态。
 */
import { useEffect, useState } from 'react';
import { Box, Button, Stack, Tooltip, Typography } from '@mui/material';
import ChevronLeftOutlined from '@mui/icons-material/ChevronLeftOutlined';
import ChevronRightOutlined from '@mui/icons-material/ChevronRightOutlined';
import FileDownloadOutlined from '@mui/icons-material/FileDownloadOutlined';
import { useShallow } from 'zustand/react/shallow';
import { useUiStore } from '@shared/stores/uiStore';
import { useSettingsStore } from '@shared/stores/settingsStore';
import { toAppError } from '@shared/errors';
import { MESSAGES } from '@shared/constants/messages';
import { useTranslation } from '@shared/i18n';
import { downloadJson } from '@shared/utils/download';
import { exportStamp } from '@shared/utils/format';
import EmptyState from '@shared/components/EmptyState';
import { useAnnotateStore } from './useAnnotateStore';
import AnnotateCanvas from './AnnotateCanvas';
import AnnotationList from './AnnotationList';
import LabelBar from './LabelBar';
import { annotationsExportFileName, buildAnnotationsExport } from './export/annotationsJson';
import { cocoExportFileName } from './export/coco';

export default function AnnotatePage(): JSX.Element {
  const { projectId, projectName, imageIds, imageId, annotationsCount, labels } = useAnnotateStore(
    useShallow((s) => ({
      projectId: s.projectId,
      projectName: s.projectName,
      imageIds: s.imageIds,
      imageId: s.imageId,
      annotationsCount: s.annotations.length,
      labels: s.labels,
    })),
  );
  const reloadImages = useAnnotateStore((s) => s.reloadImages);
  const navigate = useAnnotateStore((s) => s.navigate);
  const collectExport = useAnnotateStore((s) => s.collectExport);
  const toast = useUiStore((s) => s.toast);
  const confirm = useUiStore((s) => s.confirm);
  const lastLabel = useSettingsStore((s) => s.lastLabel);
  const setActiveLabel = useAnnotateStore((s) => s.setActiveLabel);
  const [exporting, setExporting] = useState(false);
  const { t } = useTranslation();

  // 进入页面：拉图像序列 + 恢复上次使用的标注类别
  useEffect(() => {
    void reloadImages();
    if (lastLabel !== '') {
      setActiveLabel(lastLabel);
    }
  }, [reloadImages, setActiveLabel, lastLabel]);

  /** 当前图像序号（1-based；无图 0）。 */
  const currentIndex = imageId !== null ? imageIds.indexOf(imageId) + 1 : 0;

  /**
   * JSON 导出（AN-03 冻结 schema）：聚合全项目标注 → buildAnnotationsExport → downloadJson。
   * 空标注先 confirm 提示；失败 toast（文案经 toAppError 归一化）。
   */
  const handleExportJson = async (): Promise<void> => {
    if (projectId === null) {
      toast(MESSAGES.PROJECT_NOT_SELECTED, 'warning');
      return;
    }
    if (annotationsCount === 0) {
      const ok = await confirm({
        title: t('annotate.exportConfirmTitle'),
        content: MESSAGES.ANNOTATION_EMPTY_EXPORT,
        confirmText: t('annotate.exportAnyway'),
      });
      if (!ok) {
        return;
      }
    }
    setExporting(true);
    try {
      const grouped = await collectExport();
      const json = buildAnnotationsExport(
        { id: projectId, name: projectName ?? t('annotate.unnamedProject') },
        grouped,
      );
      downloadJson(json, annotationsExportFileName(projectName ?? t('annotate.unnamedProject'), exportStamp()));
      toast(MESSAGES.ANNOTATION_EXPORTED, 'success');
    } catch (error) {
      toast(toAppError(error).message, 'error');
    } finally {
      setExporting(false);
    }
  };

  /** COCO 导出（P1 占位入口，点击提示暂未开放）。 */
  const handleExportCoco = async (): Promise<void> => {
    void cocoExportFileName('占位', '占位'); // P1 启用时使用
    toast(t('annotate.cocoPlaceholder'), 'info');
  };

  /* —— 空态分支 —— */
  if (projectId === null) {
    return (
      <Box sx={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <EmptyState title={MESSAGES.PROJECT_NOT_SELECTED} description={t('annotate.noProjectHint')} />
      </Box>
    );
  }
  if (imageIds.length === 0) {
    return (
      <Box sx={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <EmptyState title={t('images.emptyTitle')} description={t('annotate.noImagesHint')} />
      </Box>
    );
  }

  return (
    <Box sx={{ height: '100%', display: 'flex', overflow: 'hidden' }}>
      <LabelBar />

      <AnnotateCanvas />

      {/* 右侧栏：图像导航 + 标注列表 + 导出操作 */}
      <Stack
        sx={{ width: 260, flexShrink: 0, borderLeft: 1, borderColor: 'divider', overflow: 'hidden' }}
      >
        {/* 图像导航条 */}
        <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 1.5, py: 1 }}>
          <Tooltip title={t('images.prev')}>
            <span>
              <Button size="small" disabled={currentIndex <= 1} onClick={() => void navigate(-1)}>
                <ChevronLeftOutlined />
              </Button>
            </span>
          </Tooltip>
          <Typography variant="body2" sx={{ flex: 1, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
            {currentIndex} / {imageIds.length}
          </Typography>
          <Tooltip title={t('images.next')}>
            <span>
              <Button size="small" disabled={currentIndex >= imageIds.length} onClick={() => void navigate(1)}>
                <ChevronRightOutlined />
              </Button>
            </span>
          </Tooltip>
        </Stack>
        <Box sx={{ px: 1.5, pb: 1 }}>
          <Typography variant="caption" color="text.secondary" noWrap>
            {t('annotate.labelsLine', { labels: labels.join('、') })}
          </Typography>
        </Box>

        {/* 标注列表 */}
        <Stack direction="row" alignItems="center" sx={{ px: 1.5, py: 0.5 }}>
          <Typography variant="subtitle2">{t('annotate.listTitle', { count: annotationsCount })}</Typography>
        </Stack>
        <AnnotationList />

        {/* 导出操作 */}
        <Stack spacing={1} sx={{ p: 1.5, borderTop: 1, borderColor: 'divider' }}>
          <Button
            variant="contained"
            startIcon={<FileDownloadOutlined />}
            disabled={exporting}
            onClick={() => void handleExportJson()}
          >
            {t('annotate.exportJson')}
          </Button>
          <Button size="small" disabled onClick={() => void handleExportCoco()}>
            {t('annotate.cocoButton')}
          </Button>
        </Stack>
      </Stack>
    </Box>
  );
}
