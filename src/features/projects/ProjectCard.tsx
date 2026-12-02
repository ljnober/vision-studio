/**
 * ProjectCard —— 项目卡片（T12）。
 * 展示：名称、四项统计（图像/节点/标注/模型）、updatedAt；操作：选中进入、重命名、删除。
 * 删除走 uiStore.confirm 二次确认（级联文案收敛 messages.ts）。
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
import type { Project } from '@shared/types';
import { useProjectStore } from './useProjectStore';

export interface ProjectCardProps {
  project: Project;
  /** 是否为当前项目（高亮 + 禁止重复 select） */
  current: boolean;
}

/** 统计 Chip 定义（中文标签 + 取值器）。 */
function statChips(project: Project): { label: string; value: number }[] {
  return [
    { label: '图像', value: project.stats.imageCount },
    { label: '节点', value: project.stats.nodeCount },
    { label: '标注', value: project.stats.annotationCount },
    { label: '模型', value: project.stats.modelCount },
  ];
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

  /** 删除二次确认（级联删除文案冻结于 messages.ts）。 */
  const handleDelete = async (): Promise<void> => {
    const ok = await confirm({
      title: MESSAGES.CONFIRM_DELETE_PROJECT(project.name),
      confirmText: '删除',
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
      useUiStore.getState().toast('项目名称不能为空', 'warning');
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
        borderRadius: 2,
        borderColor: current ? 'primary.main' : 'divider',
        boxShadow: current ? 2 : 0,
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
                  bgcolor: 'background.paper',
                  color: 'text.primary',
                  fontFamily: 'inherit',
                }}
              />
            ) : (
              <Typography variant="h4" noWrap sx={{ flex: 1 }}>
                {project.name}
              </Typography>
            )}
            {current && <Chip size="small" color="primary" label="当前" />}
          </Stack>

          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
            {statChips(project).map(({ label, value }) => (
              <Chip
                key={label}
                size="small"
                variant="outlined"
                label={`${label} ${value}`}
                sx={{ color: 'text.secondary' }}
              />
            ))}
          </Stack>

          <Typography variant="caption" color="text.disabled">
            更新于 {formatDateTime(project.updatedAt)}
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
            <Tooltip title="确认重命名">
              <IconButton size="small" color="primary" onClick={submitRename}>
                <CheckOutlined fontSize="small" />
              </IconButton>
            </Tooltip>
            <Tooltip title="取消">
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
            <Tooltip title="重命名">
              <IconButton
                size="small"
                aria-label={`重命名项目 ${project.name}`}
                onClick={() => {
                  setDraftName(project.name);
                  setRenaming(true);
                }}
              >
                <EditOutlined fontSize="small" />
              </IconButton>
            </Tooltip>
            <Tooltip title="删除项目">
              <IconButton
                size="small"
                color="error"
                aria-label={`删除项目 ${project.name}`}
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
