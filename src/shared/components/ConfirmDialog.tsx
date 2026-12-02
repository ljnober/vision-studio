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
import { settleConfirm, useUiStore } from '@shared/stores/uiStore';

/** 确认/取消按钮的固定中文文案。 */
const CONFIRM_LABEL = '确定';
const CANCEL_LABEL = '取消';
/** 破坏性操作确认按钮颜色。 */
const DESTRUCTIVE_COLOR = 'error' as const;

export default function ConfirmDialog(): JSX.Element | null {
  const confirmState = useUiStore((s) => s.confirmState);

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
        <Button onClick={() => settleConfirm(false)}>{CANCEL_LABEL}</Button>
        <Button
          onClick={() => settleConfirm(true)}
          color={confirmState.destructive ? DESTRUCTIVE_COLOR : 'primary'}
          variant="contained"
          autoFocus
        >
          {confirmState.confirmText ?? CONFIRM_LABEL}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
