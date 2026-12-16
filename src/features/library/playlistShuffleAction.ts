import {accountEpoch} from '../../services/accountScope'
import {listPlaylistTracks, reorderPlaylist} from '../../services/desktopApi'
import {shufflePlaylistPlan} from '../../domain/playlistShuffle'

/**
 * Write a new random row order back to the playlist itself.
 *
 * This is the playlist's own order, not the playback shuffle mode: after it
 * settles, the rows on screen and "播放全部" both start from the new order.
 * Returns false when nothing was written (a single-row playlist, or an order
 * identical to the current one).
 */
export async function shufflePlaylistInPlace(playlistId: string, random?: () => number) {
  const epoch = accountEpoch()
  const tracks = await listPlaylistTracks(playlistId)
  if (epoch !== accountEpoch()) throw new Error('ACCOUNT_SESSION_EXPIRED')
  const rows = tracks.map(track => ({
    id: track.id,
    artist: track.artist || track.importedEntry?.song.artists.join(' / '),
    bvid: track.source.bvid
  }))
  const plan = shufflePlaylistPlan(playlistId, rows, random)
  if (plan.expected.length < 2) return false
  if (plan.expected.join('\u0000') === plan.ordered.join('\u0000')) return false
  await reorderPlaylist(playlistId, plan.expected, plan.ordered)
  return true
}
