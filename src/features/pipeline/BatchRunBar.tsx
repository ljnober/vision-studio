/**
 * BatchRunBar —— 播放器式批量运行控制条（gallery 功能，位于底部图像 gallery 上方）。
 *
 * 职责：渲染批量运行的全部控制按钮 + 进度指示（当前张 / 总数），动作经 props 下发的
 * controller 入口触发，共享状态读 useBatchRunStore（组件零 IndexedDB 直触）。
 *
 * 按钮与 mode 联动表（disabled 判定）：
 * - idle            ：单张/连续/到最后/到第一/上一张/下一张 可用；暂停/继续/停止禁用
 * - running-single  ：停止可用；其余禁用（引擎单飞行，单张内不可暂停）
 * - running-continuous：暂停/停止 可用；其余禁用（批量推进中不接收手动跳转）
 * - paused          ：继续/停止 可用；上一张/下一张 可用（只移动位置，不推进）；其余禁用
 *
 * 图标分配：运行到最后=FastForwardOutlined、运行到第一张=FastRewindOutlined、
 * 上一张=ChevronLeftOutlined、下一张=ChevronRightOutlined、播放=PlayArrowOutlined、
 * 暂停=PauseOutlined、继续=PlayArrowOutlined、停止=StopOutlined、连续运行=LoopOutlined。
 * 每个按钮均有 aria-label + Tooltip，文案取 pipeline.gallery.* 新增 i18n key。
 */
import { Box, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import ChevronLeftOutlined from '@mui/icons-material/ChevronLeftOutlined';
import ChevronRightOutlined from '@mui/icons-material/ChevronRightOutlined';
import FastForwardOutlined from '@mui/icons-material/FastForwardOutlined';
import FastRewindOutlined from '@mui/icons-material/FastRewindOutlined';
import LoopOutlined from '@mui/icons-material/LoopOutlined';
import PauseOutlined from '@mui/icons-material/PauseOutlined';
import PlayArrowOutlined from '@mui/icons-material/PlayArrowOutlined';
import StopOutlined from '@mui/icons-material/StopOutlined';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from '@shared/i18n';
import type { ImageId } from '@shared/types';
import { useBatchRunStore } from './useBatchRunStore';

/** 批量运行动作集合（useBatchRunController 的返回值形状；类型层解耦，避免循环引用）。 */
export interface BatchRunActions {
  busy: boolean;
  runSingle: () => void;
  runContinuous: () => void;
  runToEnd: () => void;
  runToFirst: () => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  prev: () => void;
  next: () => void;
  runImage: (id: ImageId) => void;
}

export interface BatchRunBarProps {
  /** 动作入口（PipelineWorkbench 顶层调用 useBatchRunController 后下传）。 */
  actions: BatchRunActions;
  /** gallery 列表总数（进度指示分母；列表为空时整条隐藏，不会出现 0 分母渲染）。 */
  total: number;
}

/**
 * BatchRunBar：播放器式控制条（图标按钮 + 进度），纯受控展示。
 */
export default function BatchRunBar({ actions, total }: BatchRunBarProps): JSX.Element {
  const { t } = useTranslation();
  const { mode, currentIndex, pauseRequested } = useBatchRunStore(
    useShallow((s) => ({
      mode: s.mode,
      currentIndex: s.currentIndex,
      pauseRequested: s.pauseRequested,
    })),
  );

  /** 批量是否进行中（连续运行或挂起）。 */
  const inBatch = mode === 'running-continuous' || mode === 'paused';
  /** 引擎是否正被批量 driver 占用（单张或连续的单张执行阶段）。 */
  const engineBusy = mode === 'running-single' || inBatch || actions.busy;
  /** 手动跳转可用：idle 或 paused（paused 时只移动选中位置，不推进批量）。 */
  const canStep = mode === 'idle' || mode === 'paused';
  /** 当前进度（1 起；未定位显示 1）。 */
  const current = currentIndex >= 0 ? currentIndex + 1 : 1;

  return (
    <Box
      sx={{
        borderTop: 1,
        borderColor: 'divider',
        bgcolor: 'background.paper',
        px: 1.5,
        py: 0.5,
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        gap: 0.5,
        overflowX: 'auto',
        overflowY: 'hidden',
      }}
    >
      <Stack direction="row" spacing={0.5} alignItems="center" sx={{ flexShrink: 0 }}>
        {/* 运行到第一张：连续运行、回绕到头跑完第一张停止 */}
        <Tooltip title={t('pipeline.gallery.firstAria')}>
          <span>
            <IconButton
              size="small"
              aria-label={t('pipeline.gallery.firstAria')}
              disabled={!canStep || engineBusy || total === 0}
              onClick={actions.runToFirst}
            >
              <FastRewindOutlined fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        {/* 上一张：只移动位置，不自动运行 */}
        <Tooltip title={t('pipeline.gallery.prevAria')}>
          <span>
            <IconButton
              size="small"
              aria-label={t('pipeline.gallery.prevAria')}
              disabled={!canStep || total === 0}
              onClick={actions.prev}
            >
              <ChevronLeftOutlined fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        {/* 播放 / 暂停 / 继续：按 mode 合并为一个主按钮 */}
        {mode === 'running-continuous' ? (
          <Tooltip title={t('pipeline.gallery.pauseAria')}>
            <span>
              <IconButton size="small" aria-label={t('pipeline.gallery.pauseAria')} onClick={actions.pause}>
                <PauseOutlined fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        ) : mode === 'paused' ? (
          <Tooltip title={t('pipeline.gallery.resumeAria')}>
            <span>
              <IconButton
                size="small"
                color="primary"
                aria-label={t('pipeline.gallery.resumeAria')}
                onClick={actions.resume}
              >
                <PlayArrowOutlined fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        ) : (
          <Tooltip title={t('pipeline.gallery.playAria')}>
            <span>
              <IconButton
                size="small"
                color="primary"
                aria-label={t('pipeline.gallery.playAria')}
                disabled={engineBusy || total === 0}
                onClick={actions.runSingle}
              >
                <PlayArrowOutlined fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        )}
        {/* 停止：批量进行中/挂起/单张运行均可立即 cancel */}
        <Tooltip title={t('pipeline.gallery.stopAria')}>
          <span>
            <IconButton
              size="small"
              color="error"
              aria-label={t('pipeline.gallery.stopAria')}
              disabled={mode === 'idle'}
              onClick={actions.stop}
            >
              <StopOutlined fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        {/* 下一张：只移动位置，不自动运行 */}
        <Tooltip title={t('pipeline.gallery.nextAria')}>
          <span>
            <IconButton
              size="small"
              aria-label={t('pipeline.gallery.nextAria')}
              disabled={!canStep || total === 0}
              onClick={actions.next}
            >
              <ChevronRightOutlined fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        {/* 运行到最后一张：连续运行到列表尾停止（不回绕） */}
        <Tooltip title={t('pipeline.gallery.lastAria')}>
          <span>
            <IconButton
              size="small"
              aria-label={t('pipeline.gallery.lastAria')}
              disabled={!canStep || engineBusy || total === 0}
              onClick={actions.runToEnd}
            >
              <FastForwardOutlined fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        {/* 连续运行开关（循环播放语义；激活时着色） */}
        <Tooltip title={t('pipeline.gallery.loopAria')}>
          <span>
            <IconButton
              size="small"
              aria-label={t('pipeline.gallery.loopAria')}
              disabled={!canStep || engineBusy || total === 0}
              color={inBatch ? 'primary' : 'default'}
              onClick={actions.runContinuous}
            >
              <LoopOutlined fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
      </Stack>

      <Box sx={{ flex: 1 }} />

      {/* 进度指示 + 运行状态提示 */}
      <Stack direction="row" spacing={1} alignItems="center" sx={{ flexShrink: 0 }}>
        {pauseRequested && (
          <Typography variant="caption" color="warning.main">
            {t('pipeline.gallery.pausedTip')}
          </Typography>
        )}
        {mode === 'running-continuous' && !pauseRequested && (
          <Typography variant="caption" color="primary.main">
            {t('pipeline.gallery.runningTip')}
          </Typography>
        )}
        <Typography variant="caption" color="text.secondary">
          {t('pipeline.gallery.progress', { current, total })}
        </Typography>
      </Stack>
    </Box>
  );
}
