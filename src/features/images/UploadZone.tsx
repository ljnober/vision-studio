/**
 * UploadZone —— 上传区（T10；v1.2 i18n）。
 * 两个入口：FS Access 目录导入（Chromium 优先）与文件多选（input 降级/通用），
 * 均经 fsAccess.pickImages 收敛；选择结果交 useImageStore.uploadFiles。
 * 兼作拖拽落区（dragover/drop 的 DataTransfer.items 交 store 统一消费）。
 * 无内部业务状态；上传进度条由父级（ImagesPage）渲染。
 * v1.3：新增可选 sourceId prop，指定本批图片落入的图像源；省略时由 store 落默认源。
 * 「选择图像」「导入整个文件夹」为 e2e 冻结可访问名（zh 值不变）。
 */
import { useCallback, useState } from 'react';
import type { DragEvent } from 'react';
import { Box as MuiBox, Button, Paper, Stack, Typography } from '@mui/material';
import CloudUploadOutlined from '@mui/icons-material/CloudUploadOutlined';
import DriveFolderUploadOutlined from '@mui/icons-material/DriveFolderUploadOutlined';
import { isFsAccessAvailable, pickImages } from './fsAccess';
import { useImageStore } from './useImageStore';
import { toAppError } from '@shared/errors';
import { useUiStore } from '@shared/stores/uiStore';
import { useTranslation } from '@shared/i18n';
import type { ImageSourceId } from '@shared/types';

/** 是否提供「整文件夹导入」按钮（依赖 showDirectoryPicker）。 */
const DIRECTORY_PICKER_AVAILABLE = isFsAccessAvailable();

export interface UploadZoneProps {
  /** 本批图片落目标源；省略时由 useImageStore.uploadFiles 落项目默认源。 */
  sourceId?: ImageSourceId;
}

/**
 * UploadZone：点击选择/拖拽上传入口。
 * onFiles 选择统一走 pickImages → uploadFiles；项目守卫收口在 store 层。
 */
export default function UploadZone({ sourceId }: UploadZoneProps = {}): JSX.Element {
  const uploadFiles = useImageStore((s) => s.uploadFiles);
  const toast = useUiStore((s) => s.toast);
  const [dragOver, setDragOver] = useState(false);
  const { t } = useTranslation();

  /** 统一入口：项目守卫由 store 承担；此处只过滤用户取消，并透传目标源。 */
  const handleFiles = useCallback(
    (files: File[]) => {
      if (files.length === 0) {
        return; // 用户取消：静默
      }
      void uploadFiles(files, sourceId);
    },
    [sourceId, uploadFiles],
  );

  const handlePickFiles = useCallback(async () => {
    try {
      const { files } = await pickImages('files');
      handleFiles(files);
    } catch (error) {
      toast(toAppError(error).message, 'error');
    }
  }, [handleFiles, toast]);

  const handlePickDirectory = useCallback(async () => {
    try {
      const { files } = await pickImages('directory');
      handleFiles(files);
    } catch (error) {
      toast(toAppError(error).message, 'error');
    }
  }, [handleFiles, toast]);

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragOver(false);
      // DataTransfer.files 已是浏览器过滤后的文件列表，交 store 按白名单入库
      handleFiles(Array.from(event.dataTransfer.files));
    },
    [handleFiles],
  );

  return (
    <Paper
      variant="outlined"
      onDragOver={(event) => {
        event.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
      sx={{
        borderRadius: 2,
        borderStyle: 'dashed',
        borderWidth: 2,
        borderColor: dragOver ? 'primary.main' : 'var(--vs-border-strong)',
        bgcolor: dragOver ? 'var(--vs-bg-hover)' : 'transparent',
        transition: (th) => th.transitions.create(['border-color', 'background-color']),
      }}
    >
      <Stack
        alignItems="center"
        spacing={1.5}
        sx={{ px: 3, py: 4, textAlign: 'center' }}
      >
        <MuiBox
        component="svg"
        width={44}
        height={44}
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden
        sx={{ color: 'text.disabled' }}
      >
        <path d="M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM14 13v4h-4v-4H7l5-5 5 5h-3z" />
      </MuiBox>
        <Typography variant="body1" color="text.secondary">
          {t('images.dropHint')}
        </Typography>
        <Stack direction="row" spacing={1.5}>
          <Button variant="contained" startIcon={<CloudUploadOutlined />} onClick={() => void handlePickFiles()}>
            {t('images.pick')}
          </Button>
          {DIRECTORY_PICKER_AVAILABLE && (
            <Button
              variant="outlined"
              startIcon={<DriveFolderUploadOutlined />}
              onClick={() => void handlePickDirectory()}
            >
              {t('images.pickDirectory')}
            </Button>
          )}
        </Stack>
      </Stack>
    </Paper>
  );
}
