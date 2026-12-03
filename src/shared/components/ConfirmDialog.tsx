/**
 * ConfirmDialog —— 全局确认对话框宿主（T02）。
 * 消费 uiStore.confirmState；由 uiStore.confirm() 以 Promise 方式触发，
 * resolve(true/false) 后自动关闭。全应用最多同时存在一个未决确认。
 */
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
} from '@mui/material';
import { useTranslation } from '@shared/i18n';
import { settleConfirm, useUiStore } from '@shared/stores/uiStore';

/** 破坏性操作确认按钮颜色。 */
const DESTRUCTIVE_COLOR = 'error' as const;

export default function ConfirmDialog(): JSX.Element | null {
  const confirmState = useUiStore((s) => s.confirmState);
  const { t } = useTranslation();

  if (confirmState === null) {
    return null;
  }

  return (
    <Dialog
      open
      onClose={() => settleConfirm(false)}
      aria-labelledby="confirm-dialog-title"
      aria-describedby="confirm-dialog-content"
    >
      <DialogTitle id="confirm-dialog-title">{confirmState.title}</DialogTitle>
      {confirmState.content !== undefined && confirmState.content.length > 0 && (
        <DialogContent>
          <DialogContentText id="confirm-dialog-content" sx={{ whiteSpace: 'pre-line' }}>
            {confirmState.content}
          </DialogContentText>
        </DialogContent>
      )}
      <DialogActions>
        <Button onClick={() => settleConfirm(false)}>{t('common.cancel')}</Button>
        <Button
          onClick={() => settleConfirm(true)}
          color={confirmState.destructive ? DESTRUCTIVE_COLOR : 'primary'}
          variant="contained"
          autoFocus
        >
          {confirmState.confirmText ?? t('common.confirm')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
