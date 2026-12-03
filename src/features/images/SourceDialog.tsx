/**
 * SourceDialog —— 图像源新建 / 重命名对话框（T-SRC-04，v1.3 i18n）。
 *
 * 职责：收集源名称（trim 后非空）与新建时的类型（P0 仅 folder / gallery，
 * camera 仅保留枚举不开放入口）；调用 useSourceStore 的 createSource / renameSource。
 * 二次确认（删除）属于 SourceStore 职责，不在本组件重复。
 * 所有新增可访问名均使用 sources.* 新 key，不占用 ❄ 冻结清单中的名称。
 */
import { useEffect, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import type { ImageSource, ImageSourceKind } from '@shared/types';
import { useUiStore } from '@shared/stores/uiStore';
import { useTranslation } from '@shared/i18n';
import { useSourceStore } from './useSourceStore';

/** 对话框行为：create=新建源，rename=重命名已有源。 */
export type SourceDialogMode = 'create' | 'rename';

export interface SourceDialogProps {
  open: boolean;
  mode: SourceDialogMode;
  /** rename 模式必填：被重命名的源。 */
  source?: ImageSource;
  onClose: () => void;
}

/** P0 开放的源类型（camera 仅枚举预留，不放入口）。 */
const EDITABLE_KINDS: readonly ImageSourceKind[] = ['folder', 'gallery'];

/** 源类型 → 文案 key。 */
const KIND_LABEL: Record<'folder' | 'gallery', 'sources.kindFolder' | 'sources.kindGallery'> = {
  folder: 'sources.kindFolder',
  gallery: 'sources.kindGallery',
};

/**
 * SourceDialog：受控对话框。打开或目标源变化时重置表单，避免上一次输入残留。
 */
export default function SourceDialog({
  open,
  mode,
  source,
  onClose,
}: SourceDialogProps): JSX.Element {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ImageSourceKind>('folder');
  const [submitting, setSubmitting] = useState(false);
  const createSource = useSourceStore((s) => s.createSource);
  const renameSource = useSourceStore((s) => s.renameSource);
  const toast = useUiStore((s) => s.toast);
  const { t } = useTranslation();

  // 每次打开（或切换目标）重置表单；关闭时清空，避免下次打开闪现旧值。
  useEffect(() => {
    if (open) {
      setName(source?.name ?? '');
      setKind(source?.kind === 'gallery' ? 'gallery' : 'folder');
    } else {
      setName('');
      setKind('folder');
    }
    setSubmitting(false);
  }, [open, mode, source?.id, source?.name, source?.kind]);

  /**
   * 提交：空名在 UI 层先行拦截；成功 / 失败 toast 均由 useSourceStore 统一发出，
   * 本组件不重复提示；失败时保持对话框打开供用户重试。
   */
  const handleSubmit = async (): Promise<void> => {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      toast(t('sources.nameEmpty'), 'warning');
      return;
    }
    setSubmitting(true);
    try {
      if (mode === 'create') {
        await createSource(trimmed, kind);
      } else {
        if (source === undefined) {
          toast(t('sources.nameEmpty'), 'warning');
          return;
        }
        await renameSource(source.id, trimmed);
      }
      onClose();
    } catch {
      // store 已 toast 错误（createSource rethrow 供本组件判断是否关闭）；保留表单
    } finally {
      setSubmitting(false);
    }
  };

  const title = mode === 'create' ? t('sources.create') : t('sources.rename');
  const submitLabel = mode === 'create' ? t('sources.create') : t('sources.rename');

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!submitting) {
          onClose();
        }
      }}
      maxWidth="xs"
      fullWidth
      aria-labelledby="source-dialog-title"
    >
      <DialogTitle id="source-dialog-title">{title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          <TextField
            autoFocus
            fullWidth
            label={t('sources.nameLabel')}
            placeholder={t('sources.namePlaceholder')}
            value={name}
            disabled={submitting}
            inputProps={{ 'aria-label': t('sources.nameAria') }}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !submitting) {
                void handleSubmit();
              }
            }}
          />
          {mode === 'create' && (
            <Stack spacing={0.5}>
              <Typography variant="caption" color="text.secondary">
                {t('sources.listTitle')}
              </Typography>
              <ToggleButtonGroup
                exclusive
                size="small"
                value={kind}
                disabled={submitting}
                onChange={(_event, value: ImageSourceKind | null) => {
                  if (value !== null && EDITABLE_KINDS.includes(value)) {
                    setKind(value);
                  }
                }}
              >
                {EDITABLE_KINDS.map((value) => (
                  <ToggleButton key={value} value={value}>
                    {t(KIND_LABEL[value as 'folder' | 'gallery'])}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
            </Stack>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={submitting}>
          {t('common.cancel')}
        </Button>
        <Button
          variant="contained"
          onClick={() => void handleSubmit()}
          disabled={submitting || name.trim().length === 0}
        >
          {submitLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
