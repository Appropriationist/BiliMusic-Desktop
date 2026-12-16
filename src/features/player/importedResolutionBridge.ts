import type {ImportedEntry} from '../../domain/importedEntry'
import type {Track} from '../../domain/track'

export type ImportedPlaybackOutcome =
  | {kind: 'matched'; entry: ImportedEntry; track: Track}
  | {kind: 'unmatched'; entry?: ImportedEntry; message: string}
  | {kind: 'changed'}
  | {kind: 'cancelled'}

type Resolver = (entry: ImportedEntry, signal: AbortSignal) => Promise<ImportedPlaybackOutcome>

let resolver: Resolver | undefined

/**
 * The player store knows imported placeholder rows only through this tiny
 * registry. The real matcher (which pulls in search and import services) is
 * installed once by the main-window runtime, keeping player tests free of them.
 */
export function setImportedPlaybackResolver(next: Resolver | undefined) {
  resolver = next
}

export async function resolveImportedForPlayback(entry: ImportedEntry, signal: AbortSignal): Promise<ImportedPlaybackOutcome> {
  if (!resolver) return {kind: 'unmatched', entry, message: '当前环境暂不支持自动匹配，请稍后重试或更换视频'}
  try {
    return await resolver(entry, signal)
  } catch {
    if (signal.aborted) return {kind: 'cancelled'}
    return {kind: 'unmatched', entry, message: '暂时无法匹配这首歌，请重试或更换视频'}
  }
}
