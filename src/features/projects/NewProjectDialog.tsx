/**
 * NewProjectDialog —— 新建项目对话框（T12；v1.2 i18n）。
 * 名称非空校验（trim 后为空禁止提交并提示）；Enter 提交 / Esc 取消；
 * 成功后由 store.createProject 自动 selectProject 并关闭对话框。
 * e2e 冻结可访问名：标题「新建项目」、TextField label「项目名称」、按钮「创建」。
 */
import { useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  TextField,
} from '@mui/material';
import { toAppError } from '@shared/errors';
import { useUiStore } from '@shared/stores/uiStore';
import { useTranslation } from '@shared/i18n';
import { useProjectStore } from './useProjectStore';

export interface NewProjectDialogProps {
  open: boolean;
  onClose: () => void;
}

export default function NewProjectDialog({ open, onClose }: NewProjectDialogProps): JSX.Element {
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const createProject = useProjectStore((s) => s.createProject);
  const toast = useUiStore((s) => s.toast);
  const { t } = useTranslation();

  /** 提交：非空校验 → createProject（store 内 toast 成功 + selectProject）→ 关闭。 */
  const handleSubmit = async (): Promise<void> => {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      toast(t('projects.nameEmpty'), 'warning');
      return;
    }
    setSubmitting(true);
    try {
      await createProject(trimmed);
      setName('');
      onClose();
    } catch (error) {
      toast(toAppError(error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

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
      aria-labelledby="new-project-dialog-title"
    >
      <DialogTitle id="new-project-dialog-title">{t('projects.create')}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>{t('projects.nameHint')}</DialogContentText>
        <TextField
          autoFocus
          fullWidth
          label={t('projects.nameLabel')}
          placeholder={t('projects.namePlaceholder')}
          value={name}
          disabled={submitting}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !submitting) {
              void handleSubmit();
            }
          }}
        />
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
          {t('projects.confirmCreate')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
