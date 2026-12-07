/**
 * Batch downloads: register the whole queue, then transfer one file at a time.
 *
 * The order matters, and getting it wrong was visible: preparing each track only
 * when its turn came meant the downloads page showed one row at a time, so a
 * hundred-song download looked like a hundred separate ones. Registering the
 * queue first makes every row appear immediately as `queued`, and the transfer
 * changes them one by one.
 *
 * The transfer itself stays serial on purpose. Bilibili throttles parallel
 * fetches from one session, and two files at once download slower together than
 * one after the other.
 */
import {accountQueryKey} from '../../services/queryKeys'
import type {DownloadOptions} from './downloadRequest'
import type {QueryClient} from '@tanstack/react-query'
import {create} from 'zustand'
import type {Track} from '../../domain/track'
import {accountEpoch} from '../../services/accountScope'
import {invoke} from '@tauri-apps/api/core'
import {commandErrorMessage, downloadQueuePrepare, inDesktopShell, downloadTrack, saveLibraryTrack} from '../../services/desktopApi'
import {chooseDownloadDirectory, getDownloadDirectory} from '../../services/settings'

type Batch = {total: number; completed: number; skipped: number; failures: string[]}
export const useDownloadBatch = create<{
  busy: boolean
  batch: Batch | null
  /** Set when the user stopped the batch; cleared when a new one starts. */
  cancelled: boolean
  /** True while paused; the loop waits rather than ending. */
  paused: boolean
  cancel: () => void
  pause: () => void
  resume: () => void
}>(() => ({
  busy: false,
  batch: null,
  cancelled: false,
  paused: false,
  // Only the flag changes: the loop checks it between tracks, so the file
  // already downloading finishes instead of being left half-written.
  cancel: () => {
    if (useDownloadBatch.getState().busy) useDownloadBatch.setState({cancelled: true, paused: false})
  },
  pause: () => {
    if (useDownloadBatch.getState().busy) useDownloadBatch.setState({paused: true})
  },
  resume: () => {
    if (useDownloadBatch.getState().busy) useDownloadBatch.setState({paused: false})
  }
}))

window.addEventListener('bilimusic-account-changing', () => useDownloadBatch.setState({batch: null}))

export async function startDownloadBatch(tracks: Track[], client: QueryClient, options: DownloadOptions) {
  const items = [...new Map(tracks.filter(track => track.source.provider === 'bilibili').map(track => [track.id, track])).values()]
  if (!items.length || useDownloadBatch.getState().busy) return false
  const epoch = accountEpoch()
  useDownloadBatch.setState({busy: true, batch: null, cancelled: false, paused: false})
  try {
    const directory = options.directory || (await getDownloadDirectory()) || (await chooseDownloadDirectory())
    if (!directory || epoch !== accountEpoch()) return false
    const batch: Batch = {total: items.length, completed: 0, skipped: 0, failures: []}
    useDownloadBatch.setState({batch})
    void (async () => {
      try {
        /*
          Show the queue before transferring anything.

          The library rows are written first because the `downloads` table has a
          foreign key to them; a queued download for a track the library does not
          know about would be rejected.
        */
        const saved: Track[] = []
        for (const track of items) {
          if (epoch !== accountEpoch()) return
          try {
            saved.push(await saveLibraryTrack(track))
          } catch {
            batch.failures.push(`${track.title}：无法保存歌曲信息`)
          }
        }
        if (epoch !== accountEpoch()) return
        void client.invalidateQueries({queryKey: accountQueryKey('library')})
        if (saved.length) {
          try {
            const session = inDesktopShell ? await invoke<string>('account_session') : ''
            if (session) {
              await downloadQueuePrepare(
                session,
                saved.map(track => ({
                  trackId: track.id,
                  bvid: track.source.bvid,
                  cid: track.source.cid,
                  targetDirectory: directory
                }))
              )
              void client.invalidateQueries({queryKey: accountQueryKey('downloads')})
            }
          } catch {
            // The queue rows are a convenience; the transfer below still works
            // without them, each file registering itself when it starts.
          }
        }

        for (const track of saved) {
          if (epoch !== accountEpoch()) break
          // A stop request ends the batch before the next file starts.
          if (useDownloadBatch.getState().cancelled) break
          // A pause holds here, between files, so no transfer is cut in half.
          while (useDownloadBatch.getState().paused && !useDownloadBatch.getState().cancelled) {
            await new Promise(resolve => setTimeout(resolve, 250))
            if (epoch !== accountEpoch()) return
          }
          if (useDownloadBatch.getState().cancelled) break
          try {
            const request = downloadTrack(track, directory, options.skipExisting ?? false, options.audioId, options.exportFormat)
            void client.invalidateQueries({queryKey: accountQueryKey('downloads')})
            if (await request) batch.completed++
            else batch.skipped++
          } catch (cause) {
            batch.failures.push(`${track.title}：${commandErrorMessage(cause)}`)
          }
          if (epoch === accountEpoch()) useDownloadBatch.setState({batch: {...batch, failures: [...batch.failures]}})
          void client.invalidateQueries({queryKey: accountQueryKey('downloads')})
        }
      } finally {
        useDownloadBatch.setState({busy: false, paused: false})
      }
    })()
    return true
  } finally {
    if (!useDownloadBatch.getState().batch) useDownloadBatch.setState({busy: false})
  }
}
