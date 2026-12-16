/**
 * Which screen "导入歌单" opens on.
 *
 * Only an import still in progress takes over the dialog. A finished job is
 * history (the playlist is already in the library); reopening the dialog from
 * the source picker must not jump back to that old result, even after a
 * restart restored it from local storage.
 */
export function importDialogInitialPage(job: {state: string} | null | undefined): 'sources' | 'progress' {
  return job && job.state !== 'done' ? 'progress' : 'sources'
}
