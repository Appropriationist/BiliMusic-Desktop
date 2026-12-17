import {Play, Square, SquareCheck, UserRound} from './icons'
import type {MouseEventHandler, ReactNode, Ref} from 'react'
import type {BiliVideoAccess} from '../domain/bilibili'
import {Artwork} from './Artwork'
import {CoverCount} from './CoverCount'
import {PlayingMark} from './PlayingMark'
import {PublishedDate} from './PublishedDate'
import {VideoAccessBadge} from './VideoAccessBadge'
import {formatPlayCount} from './count'
import {formatDuration} from './time'

export function VideoResultRow({
  title,
  ariaLabel,
  focusId,
  coverUrl,
  coverRef,
  count,
  countUnit,
  durationSeconds,
  uploaderName,
  playCount,
  publishedAt,
  access,
  currentId,
  disabled,
  selected,
  onClick,
  onContextMenu,
  actions
}: {
  readonly title: string
  readonly ariaLabel?: string
  readonly focusId?: string
  readonly coverUrl?: string
  readonly coverRef?: Ref<HTMLSpanElement>
  readonly count?: number
  readonly countUnit?: '个视频'
  readonly durationSeconds?: number
  readonly uploaderName?: string
  readonly playCount?: number
  readonly publishedAt?: number
  readonly access?: BiliVideoAccess
  readonly currentId?: string
  readonly disabled?: boolean
  /** Defined while the surrounding list is in multi-select; true means ticked. */
  readonly selected?: boolean
  readonly onClick: () => void
  readonly onContextMenu?: MouseEventHandler<HTMLButtonElement>
  readonly actions?: ReactNode
}) {
  const showStats = playCount !== undefined || Boolean(publishedAt)
  return (
    <div className="video-result-row playing-row" data-current-row={currentId} data-selected={selected ? 'true' : undefined}>
      <button type="button" className="video-result-play" aria-label={ariaLabel} aria-current={currentId ? 'true' : undefined} data-focus={focusId} disabled={disabled} onContextMenu={onContextMenu} onClick={onClick}>
        <span className="video-result-cover">
          {selected !== undefined && (
            <span className="video-result-select" aria-hidden="true">
              {selected ? <SquareCheck size={18} /> : <Square size={18} />}
            </span>
          )}
          <Artwork variant="thumbnail" src={coverUrl} elementRef={coverRef} />
          {durationSeconds !== undefined && durationSeconds > 0 && <span className="video-result-duration">{formatDuration(durationSeconds)}</span>}
          <span className="video-result-play-icon" aria-hidden="true">
            <Play size={17} fill="currentColor" />
          </span>
          {currentId && <PlayingMark />}
          <CoverCount count={count} unit={countUnit} single={Boolean(countUnit)} />
          <VideoAccessBadge access={access} onCover />
        </span>
        <span className="video-result-copy">
          <strong title={title}>{title}</strong>
          {(uploaderName || showStats) && (
            <span className="video-result-meta">
              {uploaderName && (
                <span className="video-result-uploader" title={uploaderName}>
                  <UserRound size={13} aria-hidden="true" />
                  <span>{uploaderName}</span>
                </span>
              )}
              {showStats && (
                <span className="video-result-stats">
                  {playCount !== undefined && (
                    <span aria-label={`${formatPlayCount(playCount)} 次播放`}>
                      <Play size={12} aria-hidden="true" />
                      {formatPlayCount(playCount)}
                    </span>
                  )}
                  <PublishedDate value={publishedAt} />
                </span>
              )}
            </span>
          )}
        </span>
      </button>
      {actions && <div className="video-result-actions">{actions}</div>}
    </div>
  )
}
