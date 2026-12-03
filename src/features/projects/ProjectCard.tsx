/**
 * ProjectCard —— 项目卡片（T12；v1.2 i18n）。
 * 展示：名称、四项统计（图像/节点/标注/模型）、updatedAt；操作：选中进入、重命名、删除。
 * 删除走 uiStore.confirm 二次确认（级联文案经 MESSAGES 薄包装实时解析）。
 * 卡片 hover 提升按 01 §5.3（translateY(-2px) + shadow-1→2 + 边框加深，150ms）。
 */
import { useState } from 'react';
import {
  Box,
  Card,
  CardActionArea,
  Chip,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import EditOutlined from '@mui/icons-material/EditOutlined';
import DeleteOutlineOutlined from '@mui/icons-material/DeleteOutlineOutlined';
import CheckOutlined from '@mui/icons-material/CheckOutlined';
import CloseOutlined from '@mui/icons-material/CloseOutlined';
import { useShallow } from 'zustand/react/shallow';
import { formatDateTime } from '@shared/utils/format';
import { MESSAGES } from '@shared/constants/messages';
import { useUiStore } from '@shared/stores/uiStore';
import { useTranslation } from '@shared/i18n';
import type { Project } from '@shared/types';
import { useProjectStore } from './useProjectStore';

export interface ProjectCardProps {
  project: Project;
  /** 是否为当前项目（高亮 + 禁止重复 select） */
  current: boolean;
}

export default function ProjectCard({ project, current }: ProjectCardProps): JSX.Element {
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(project.name);
  const { selectProject, renameProject, deleteProject } = useProjectStore(
    useShallow((s) => ({
      selectProject: s.selectProject,
      renameProject: s.renameProject,
      deleteProject: s.deleteProject,
    })),
  );
  const confirm = useUiStore((s) => s.confirm);
  const { t } = useTranslation();

  /** 统计 Chip 定义（label 为字典 key + 取值器）。 */
  const statChips = [
    { labelKey: 'projects.statImages' as const, value: project.stats.imageCount },
    { labelKey: 'projects.statNodes' as const, value: project.stats.nodeCount },
    { labelKey: 'projects.statAnnotations' as const, value: project.stats.annotationCount },
    { labelKey: 'projects.statModels' as const, value: project.stats.modelCount },
  ];

  /** 删除二次确认（级联删除文案实时解析当前语言）。 */
  const handleDelete = async (): Promise<void> => {
    const ok = await confirm({
      title: MESSAGES.CONFIRM_DELETE_PROJECT(project.name),
      confirmText: t('common.delete'),
      destructive: true,
    });
    if (ok) {
      await deleteProject(project.id);
    }
  };

  /** 重命名提交（空名回退警告，不关闭编辑态）。 */
  const submitRename = (): void => {
    const trimmed = draftName.trim();
    if (trimmed.length === 0) {
      useUiStore.getState().toast(t('projects.nameEmpty'), 'warning');
      return;
    }
    if (trimmed !== project.name) {
      void renameProject(project.id, trimmed);
    }
    setRenaming(false);
  };

  return (
    <Card
      variant="outlined"
      sx={{
        borderRadius: 2, // lg(12px) ProjectCard（01 §4.1）
        borderColor: current ? 'primary.main' : 'var(--vs-divider)',
        boxShadow: current ? 'var(--vs-shadow-2)' : 'var(--vs-shadow-1)',
        /* hover 提升（01 §5.3）：150ms cubic-bezier，禁用 scale */
        transition:
          'transform 150ms cubic-bezier(0.2, 0, 0, 1), box-shadow 150ms, border-color 150ms',
        '&:hover': {
          transform: 'translateY(-2px)',
          boxShadow: 'var(--vs-shadow-2)',
          borderColor: 'var(--vs-border-strong)',
        },
      }}
    >
      <CardActionArea
        onClick={() => {
          if (!current) {
            void selectProject(project.id);
          }
        }}
        sx={{ p: 2, height: '100%' }}
      >
        <Stack spacing={1} sx={{ alignItems: 'flex-start' }}>
          <Stack direction="row" spacing={1} sx={{ width: '100%', alignItems: 'center' }}>
            {renaming ? (
              <Box
                component="input"
                value={draftName}
                autoFocus
                onChange={(e) => setDraftName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    submitRename();
                  } else if (e.key === 'Escape') {
                    setRenaming(false);
                    setDraftName(project.name);
                  }
                }}
                onClick={(e) => e.stopPropagation()}
                sx={{
                  fontSize: '1.125rem',
                  fontWeight: 600,
                  px: 1,
                  py: 0.25,
                  border: '1px solid',
                  borderColor: 'primary.main',
                  borderRadius: 1,
                  width: '100%',
                  outline: 'none',
                  bgcolor: 'background.elevated',
                  color: 'text.primary',
                  fontFamily: 'inherit',
                }}
              />
            ) : (
              <Typography variant="h4" noWrap sx={{ flex: 1 }}>
                {project.name}
              </Typography>
            )}
            {current && (
              <Chip
                size="small"
                label={t('projects.currentBadge')}
                sx={{
                  height: 24,
                  borderRadius: 999,
                  bgcolor: 'var(--vs-bg-selected)',
                  color: 'primary.main',
                  fontSize: 12,
                }}
              />
            )}
          </Stack>

          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
            {statChips.map(({ labelKey, value }) => (
              <Chip
                key={labelKey}
                size="small"
                variant="outlined"
                label={`${t(labelKey)} ${value}`}
                sx={{ color: 'text.secondary', borderColor: 'var(--vs-border-strong)' }}
              />
            ))}
          </Stack>

          <Typography variant="caption" color="text.disabled">
            {t('projects.updatedAt', { time: formatDateTime(project.updatedAt) })}
          </Typography>
        </Stack>
      </CardActionArea>

      {/* 操作区（阻止冒泡到 CardActionArea） */}
      <Stack
        direction="row"
        spacing={0.5}
        sx={{ px: 1, pb: 1, justifyContent: 'flex-end' }}
        onClick={(e) => e.stopPropagation()}
      >
        {renaming ? (
          <>
            <Tooltip title={t('projects.renameConfirm')}>
              <IconButton size="small" color="primary" onClick={submitRename}>
                <CheckOutlined fontSize="small" />
              </IconButton>
            </Tooltip>
            <Tooltip title={t('common.cancel')}>
              <IconButton
                size="small"
                onClick={() => {
                  setRenaming(false);
                  setDraftName(project.name);
                }}
              >
                <CloseOutlined fontSize="small" />
              </IconButton>
            </Tooltip>
          </>
        ) : (
          <>
            <Tooltip title={t('common.rename')}>
              <IconButton
                size="small"
                aria-label={t('projects.renameAria', { name: project.name })}
                onClick={() => {
                  setDraftName(project.name);
                  setRenaming(true);
                }}
              >
                <EditOutlined fontSize="small" />
              </IconButton>
            </Tooltip>
            <Tooltip title={t('projects.deleteTooltip')}>
              <IconButton
                size="small"
                color="error"
                aria-label={t('projects.deleteAria', { name: project.name })}
                onClick={() => void handleDelete()}
              >
                <DeleteOutlineOutlined fontSize="small" />
              </IconButton>
            </Tooltip>
          </>
        )}
      </Stack>
    </Card>
  );
}
