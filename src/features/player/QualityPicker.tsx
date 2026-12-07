/**
 * Track quality: what is playing, and a menu to change it.
 *
 * The label is the current *actual* source, not the preference: a 132K track
 * stays 132K even when "Highest AAC" is selected, and showing the preference made
 * that indistinguishable. The menu lists what the video actually offers, so a
 * choice that is not available cannot be made.
 *
 * Changing it re-resolves the stream through the same preference path the lyrics
 * page uses — one owner for the setting, two places to reach it.
 */
import {useQuery, useQueryClient} from '@tanstack/react-query'
import {useEffect, useRef, useState} from 'react'
import {Check, ChevronDown, Headphones} from '../../shared/icons'
import {accountQueryKey} from '../../services/queryKeys'
import {getMediaOptions, getMediaPreferences, setMediaPreferences} from '../../services/mediaSources'
import type {Track} from '../../domain/track'
import './quality-picker.css'

/** Short label for the dock: the dock has no room for the full quality name. */
function shortLabel(label: string): string {
  const match = /(\d{2,4})\s*[Kk]/.exec(label)
  if (match) return `${match[1]}K`
  if (/flac|无损|hi-?res/i.test(label)) return '无损'
  if (/dolby|杜比/i.test(label)) return '杜比'
  return label.split('·').pop()?.trim() || label
}

/**
 * Three tiers, each with a fixed meaning.
 *
 * Bilibili offers four ids and which ones a video carries is up to the upload, so
 * the menu names three *intents* and reports what each resolves to for this video:
 *
 * * 高 — the highest the video actually carries, and the real number beside it;
 * * 标准 — aimed at 192K; when the video has nothing that high, the closest below,
 *   so the label is never a promise the stream cannot keep;
 * * 流畅 — the lowest, for saving data.
 *
 * The number on the right is always the true bitrate of the stream that would
 * play, which is what makes "高" honest on a video whose best is 152K.
 */
const TIERS: {id: string; label: string; hint: string}[] = [
  {id: 'best', label: '高', hint: '视频能提取的最高音质'},
  {id: 'standard', label: '标准', hint: '接近 192K，达不到就用可用的最高'},
  {id: 'smooth', label: '流畅', hint: '最低一档，最省流量'}
]

/** Pick the catalogue id that a tier resolves to for these options. */
function resolveTier(
  tier: string,
  choices: {id: number; label: string; audioQuality?: {lossless: boolean; bitrate: number}}[]
): {id: number; bitrate: number; lossless: boolean} | null {
  if (!choices.length) return null
  const sorted = [...choices].sort((a, b) => (b.audioQuality?.bitrate ?? 0) - (a.audioQuality?.bitrate ?? 0))
  const pick =
    tier === 'best'
      ? sorted[0]
      : tier === 'smooth'
        ? sorted[sorted.length - 1]
        : // Standard aims at 192K, then takes the closest below, then the closest above.
          (sorted.find(choice => Math.abs((choice.audioQuality?.bitrate ?? 0) - 192000) < 40000) ??
          sorted.find(choice => (choice.audioQuality?.bitrate ?? 0) <= 192000) ??
          sorted[0])
  return pick
    ? {id: pick.id, bitrate: pick.audioQuality?.bitrate ?? 0, lossless: Boolean(pick.audioQuality?.lossless)}
    : null
}

function formatRate(bitrate: number): string {
  return bitrate > 0 ? `${Math.round(bitrate / 1000)} kbps` : '—'
}

export function QualityPicker({
  track,
  onChanged
}: {
  readonly track: Track
  readonly onChanged: () => void | Promise<void>
}) {
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const supported = track.source.provider === 'bilibili' && track.source.cid > 0

  const options = useQuery({
    queryKey: accountQueryKey('media-options', track.id),
    queryFn: () => getMediaOptions(track.source.bvid, track.source.cid),
    staleTime: 60_000,
    enabled: supported
  })
  const preferences = useQuery({
    queryKey: accountQueryKey('media-preferences'),
    queryFn: getMediaPreferences,
    enabled: supported
  })

  useEffect(() => {
    if (!open) return
    const onPointer = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (!supported) return null

  const choices = options.data?.audio ?? []
  const selected = preferences.data?.audioId ?? 0
  /*
    What the dock shows is the stream in use, not the preference.

    "自动" is a choice, not a bitrate: on this video it resolves to whatever is
    highest, and showing the word "自动" told the user nothing about what they were
    hearing. The chip therefore reports the resolved tier and its real number, and
    only falls back to 自动 while the options are still loading.
  */
  const spoken = selected === 0 ? resolveTier('best', choices) : null
  const current = selected === 0 ? undefined : choices.find(choice => choice.id === selected)
  const label = current
    ? shortLabel(current.label)
    : spoken
      ? `${formatRate(spoken.bitrate).replace(' kbps', 'K')}`
      : '自动'

  const change = async (id: number) => {
    if (busy) return
    setBusy(true)
    try {
      await setMediaPreferences({audioId: id})
      await client.invalidateQueries({queryKey: accountQueryKey('media-preferences')})
      await onChanged()
    } finally {
      setBusy(false)
      setOpen(false)
    }
  }

  return (
    <div className="quality-picker" ref={root}>
      <button
        type="button"
        className={open ? 'quality-trigger open' : 'quality-trigger'}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`音质：${current?.label ?? '自动 · 最高可用'}`}
        title={current?.label ?? '自动 · 最高可用'}
        disabled={options.isPending}
        onClick={() => setOpen(value => !value)}
      >
        <Headphones size={15} />
        <span>{label}</span>
        <ChevronDown size={12} />
      </button>
      {open && (
        <div className="quality-menu" role="menu" aria-label="音质">
          {TIERS.map((tier, index) => {
            const resolved = resolveTier(tier.id, choices)
            /*
              A tier is checked only if it is the first one that resolves to the
              selected id.

              Several tiers can land on the same stream — a video whose best is
              134K makes 高 and 标准 both resolve to it — and checking every match
              showed two ticks for one choice, which reads as a bug. The first
              match wins; the later ones still list the same number, so the menu
              stays honest about what each would give you.
            */
            const firstMatch = resolved
              ? TIERS.findIndex(other => resolveTier(other.id, choices)?.id === resolved.id) === index
              : false
            const selectedId = resolveTier('best', choices)?.id === selected || selected === 0 ? resolveTier('best', choices)?.id : selected
            const active = firstMatch && resolved?.id === selectedId
            return (
              <button
                key={tier.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                className={active ? 'quality-item active' : 'quality-item'}
                disabled={busy || !resolved}
                onClick={() => resolved && void change(resolved.id)}
              >
                <span>
                  <strong>{tier.label}</strong>
                  {/*
                    The real numbers, always. A tier name that promised 192K on a
                    132K video was the thing this menu was meant to stop.
                  */}
                  <small>
                    {resolved
                      ? `${resolved.lossless ? '无损' : '有损'} · ${formatRate(resolved.bitrate)}`
                      : tier.hint}
                  </small>
                </span>
                {active && <Check size={14} />}
              </button>
            )
          })}
          {!choices.length && !options.isPending && (
            <p className="quality-empty">这个视频只提供一条音轨，无法切换。</p>
          )}
        </div>
      )}
    </div>
  )
}
