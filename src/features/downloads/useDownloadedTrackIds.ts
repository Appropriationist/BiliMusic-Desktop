/**
 * Which tracks are already on disk.
 *
 * One query, one cache entry, one answer — instead of each list deciding for itself
 * whether to ask. The downloads page, the library, a playlist and a video's parts
 * all need the same fact for the same reason: a menu that offers "下载歌曲" for a
 * song it has already downloaded is a menu that does not know what it is looking
 * at.
 *
 * The set holds *track ids* of completed downloads only. A queued or failed record
 * is not on disk yet, so those tracks still offer the download.
 *
 * Shares `accountQueryKey('downloads')` with the downloads page, so visiting that
 * page warms this one and a download finishing updates both.
 */
import {useMemo} from 'react'
import {useQuery} from '@tanstack/react-query'
import {accountQueryKey} from '../../services/queryKeys'
import {listDownloads} from '../../services/desktopApi'

export function useDownloadedTrackIds(): ReadonlySet<string> {
  const downloads = useQuery({
    queryKey: accountQueryKey('downloads'),
    queryFn: listDownloads,
    // A download takes seconds; this only has to be fresh enough that a finished
    // file shows up without reopening the app.
    staleTime: 30_000
  })
  return useMemo(
    () => new Set((downloads.data ?? []).filter(record => record.status === 'completed').map(record => record.trackId)),
    [downloads.data]
  )
}
