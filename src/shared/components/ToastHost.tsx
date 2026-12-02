/**
 * ToastHost —— 全局 Toast 宿主（T02）。
 * 消费 uiStore.toasts 渲染 MUI Snackbar + Alert；
 * 关闭有两种来源：自动定时（autoHide）与用户点击关闭，统一走 dismissToast。
 */
import { Alert, Snackbar, Stack } from '@mui/material';
import { dismissToast, TOAST_AUTO_HIDE_MS, useUiStore } from '@shared/stores/uiStore';

/** MUI Alert severity 与 ToastItem.severity 同名，可直接透传。 */
export default function ToastHost(): JSX.Element {
  const toasts = useUiStore((s) => s.toasts);

  return (
    <Stack
      spacing={1}
      sx={{
        position: 'fixed',
        bottom: 24,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: (t) => t.zIndex.snackbar,
        pointerEvents: 'none',
      }}
    >
      {toasts.map((t) => (
        <Snackbar
          key={t.id}
          open
          autoHideDuration={TOAST_AUTO_HIDE_MS}
          onClose={() => dismissToast(t.id)}
          ClickAwayListenerProps={{ onClickAway: () => dismissToast(t.id) }}
          sx={{ position: 'static', pointerEvents: 'auto' }}
        >
          <Alert
            variant="filled"
            severity={t.severity}
            onClose={() => dismissToast(t.id)}
            sx={{ width: '100%', minWidth: 280, boxShadow: 2 }}
          >
            {t.message}
          </Alert>
        </Snackbar>
      ))}
    </Stack>
  );
}
