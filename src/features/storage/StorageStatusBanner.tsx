/**
 * 存储状态 Banner（T05，架构 §5.2 / §6 提示通道）。
 *
 * 非阻断的顶部 Alert：仅在「能力降级 noticeKey / 迁移进行中 / 存在失效图像」时显示。
 * - 文案全部来自新增 i18n storage.*，aria-label 用新值「存储空间状态」，
 *   不复用也不抢占任何既有冻结可访问名；
 * - 失效图像提供「删除失效图像」按钮：listInvalidImageIds() → 逐个 deleteImage(id)
 *   （既有冻结 API）→ 重新列失效 id 刷新 invalidCount；不引入新路由/弹窗；
 * - 关闭按钮 aria-label 用 storage.banner.close（『关闭存储提示』），
 *   刻意区别于 common.close='关闭'，避免与灯箱/预览的冻结可访问名歧义。
 */
import { useState } from 'react';
import { Alert, Button, IconButton, Stack, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { deleteImage, listInvalidImageIds } from '@persistence';
import { toAppError } from '@shared/errors';
import { useTranslation } from '@shared/i18n';
import { useUiStore } from '@shared/stores/uiStore';
import { useStorageStatusStore } from '@shared/stores/storageStatusStore';
import type { ImageId } from '@shared/types';

/** 当前展示条件的签名：变化时重新显示（用户关掉后若出现新状态仍会再提示）。 */
function signatureOf(noticeKey: string | null, running: boolean, phase: string, count: number): string {
  return `${noticeKey ?? ''}|${running ? '1' : '0'}|${phase}|${count}`;
}

/** 存储状态 Banner（无状态时返回 null，不占据布局空间）。 */
export default function StorageStatusBanner(): JSX.Element | null {
  const capability = useStorageStatusStore((s) => s.capability);
  const migration = useStorageStatusStore((s) => s.migration);
  const invalidCount = useStorageStatusStore((s) => s.invalidCount);
  const { t } = useTranslation();
  const [dismissedSignature, setDismissedSignature] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const noticeKey = capability?.noticeKey ?? null;
  const running = migration.running;
  const signature = signatureOf(noticeKey, running, migration.phase, invalidCount);
  const visible = noticeKey !== null || running || invalidCount > 0;
  if (!visible || signature === dismissedSignature) {
    return null;
  }

  /** 删除全部失效图像：逐个调用冻结 API deleteImage，完成后刷新计数。 */
  const handleDeleteInvalid = async (): Promise<void> => {
    setDeleting(true);
    try {
      const ids: ImageId[] = await listInvalidImageIds();
      for (const id of ids) {
        await deleteImage(id);
      }
      const remaining = await listInvalidImageIds();
      useStorageStatusStore.getState().setInvalidCount(remaining.length);
    } catch (error) {
      useUiStore.getState().toast(toAppError(error).message, 'warning');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Alert
      severity={noticeKey !== null ? 'warning' : 'info'}
      aria-label={t('storage.banner.ariaLabel')}
      square
      action={
        <Stack direction="row" spacing={0.5} alignItems="center">
          {invalidCount > 0 && (
            <Button
              size="small"
              color="inherit"
              disabled={deleting}
              onClick={() => void handleDeleteInvalid()}
            >
              {t('storage.banner.deleteInvalid')}
            </Button>
          )}
          <IconButton
            size="small"
            color="inherit"
            aria-label={t('storage.banner.close')}
            onClick={() => setDismissedSignature(signature)}
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        </Stack>
      }
      sx={{ flex: '0 0 auto', py: 0.5 }}
    >
      <Typography variant="body2" component="span">
        {t('storage.banner.title')}
        {'：'}
        {noticeKey !== null && `${t(noticeKey)} `}
        {running && `${t('storage.banner.migration', {
          phase: migration.phase,
          done: migration.done,
          total: migration.total,
        })} `}
        {invalidCount > 0 && t('storage.banner.invalidCount', { count: invalidCount })}
      </Typography>
    </Alert>
  );
}
