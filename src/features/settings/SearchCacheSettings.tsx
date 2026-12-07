/**
 * Search cache ceiling, in the settings page.
 *
 * A search answer is a few kilobytes, so the default is no ceiling: a user who
 * searches a lot should not have their history silently dropped. The ceiling
 * exists for the person who wants a bound, and pruning is least-recently-used so
 * the cost of setting one stays predictable.
 *
 * The current usage is shown next to the control. A size setting with no
 * feedback is a setting you cannot reason about.
 */
import {useState} from 'react'
import {Trash2} from '../../shared/icons'
import {useSearchCacheSettings} from '../../services/searchCache'

/** Offered ceilings. `0` is the default and means no limit. */
const presets = [0, 50, 200, 500, 1024]

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function SearchCacheSettings() {
  const limitMb = useSearchCacheSettings(state => state.limitMb)
  const usedBytes = useSearchCacheSettings(state => state.usedBytes)
  const setLimitMb = useSearchCacheSettings(state => state.setLimitMb)
  const clear = useSearchCacheSettings(state => state.clear)
  const [notice, setNotice] = useState('')

  return (
    <div className="search-cache-settings">
      <div className="search-cache-row">
        <span>
          <strong>搜索缓存上限</strong>
          <small>{limitMb === 0 ? '不限制 · 当前占用 ' : `最多 ${limitMb} MB · 当前占用 `}{formatBytes(usedBytes)}</small>
        </span>
        <div className="search-cache-presets" role="radiogroup" aria-label="搜索缓存上限">
          {presets.map(value => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={limitMb === value}
              className={limitMb === value ? 'active' : undefined}
              onClick={() => {
                setLimitMb(value)
                setNotice(value === 0 ? '已设为不限制' : `已设为 ${value} MB，超出的旧缓存会被清理`)
              }}
            >
              {value === 0 ? '不限制' : `${value} MB`}
            </button>
          ))}
        </div>
      </div>
      <div className="search-cache-row">
        <span>
          <strong>清空搜索缓存</strong>
          <small>只删除缓存的搜索结果，不影响歌单、收藏和下载</small>
        </span>
        <button
          type="button"
          className="search-cache-clear"
          onClick={() => {
            clear()
            setNotice('已清空搜索缓存')
          }}
        >
          <Trash2 size={14} />
          清空
        </button>
      </div>
      {notice && (
        <p role="status" className="search-cache-notice">
          {notice}
        </p>
      )}
    </div>
  )
}
