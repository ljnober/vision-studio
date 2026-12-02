/**
 * NewProjectDialog —— 新建项目对话框（T12）。
 * 名称非空校验（trim 后为空禁止提交并提示）；Enter 提交 / Esc 取消；
 * 成功后由 store.createProject 自动 selectProject 并关闭对话框。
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
import { useProjectStore } from './useProjectStore';

export interface NewProjectDialogProps {
  open: boolean;
  onClose: () => void;
}

/** 对话框标题/占位文案。 */
const DIALOG_TITLE = '新建项目';
const NAME_LABEL = '项目名称';
const NAME_PLACEHOLDER = '如：产线缺陷检测';
const CONFIRM_LABEL = '创建';
const CANCEL_LABEL = '取消';
const HINT_TEXT = '项目将保存在浏览器本地（IndexedDB），包含图像、工具流画布、模型与标注。';

export default function NewProjectDialog({ open, onClose }: NewProjectDialogProps): JSX.Element {
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const createProject = useProjectStore((s) => s.createProject);
  const toast = useUiStore((s) => s.toast);

  /** 提交：非空校验 → createProject（store 内 toast 成功 + selectProject）→ 关闭。 */
  const handleSubmit = async (): Promise<void> => {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      toast('项目名称不能为空', 'warning');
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
      <DialogTitle id="new-project-dialog-title">{DIALOG_TITLE}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>{HINT_TEXT}</DialogContentText>
        <TextField
          autoFocus
          fullWidth
          label={NAME_LABEL}
          placeholder={NAME_PLACEHOLDER}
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
          {CANCEL_LABEL}
        </Button>
        <Button
          variant="contained"
          onClick={() => void handleSubmit()}
          disabled={submitting || name.trim().length === 0}
        >
          {CONFIRM_LABEL}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
