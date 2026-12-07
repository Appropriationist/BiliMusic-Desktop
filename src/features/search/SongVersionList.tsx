/**
 * The list of versions under a song.
 *
 * Shared by both result lists so a version always looks and behaves the same.
 * The kind label is the point: it says what you are about to play (原唱 / 现场 /
 * 翻唱 / 演奏 / 谱教学) before you play it, because for a song like 野孩子 the
 * difference between the studio take and a live one is the whole decision.
 */
import {Download, Play, Plus} from '../../shared/icons'
import type {SongVersion} from '../../domain/bilibili'
import {formatDuration} from '../../shared/time'

export function SongVersionList({
  versions,
  best,
  onPlay,
  onAddToPlaylist,
  onDownload
}: {
  readonly versions: SongVersion[]
  readonly best: number
  readonly onPlay: (version: SongVersion) => void
  readonly onAddToPlaylist?: (version: SongVersion) => void
  readonly onDownload?: (version: SongVersion) => void
}) {
  return (
    <ul className="song-version-list">
      {versions.map((version, index) => (
        <li key={version.bvid} className={index === best ? 'song-version-row best' : 'song-version-row'}>
          <button type="button" className="song-version-play" aria-label={`播放 ${version.title}`} onClick={() => onPlay(version)}>
            <Play size={13} fill="currentColor" />
          </button>
          <span className={`song-version-kind kind-${version.kind}`}>{version.kindLabel}</span>
          <span className="song-version-name" title={version.title}>
            {version.title}
          </span>
          <small className="song-version-by">
            {version.uploaderName}
            {version.durationSeconds > 0 && ` · ${formatDuration(version.durationSeconds)}`}
          </small>
          <span className="song-version-actions">
            {onDownload && (
              <button type="button" aria-label="下载此版本" title="下载此版本" onClick={() => onDownload(version)}>
                <Download size={14} />
              </button>
            )}
            {onAddToPlaylist && (
              <button type="button" aria-label="收藏此版本" title="收藏此版本" onClick={() => onAddToPlaylist(version)}>
                <Plus size={14} />
              </button>
            )}
          </span>
          {/* The score explains the order; hovering shows the rules that fired. */}
          <span className="song-version-score" title={version.why.join('·')}>
            {Math.round(version.score)}
          </span>
        </li>
      ))}
    </ul>
  )
}
