/**
 * How to reach this build's maintainers.
 *
 * The upstream panel offered an in-app form that posted to a feedback API. This
 * fork does not run that API, and an entry that only fails is worse than no
 * entry: it asks the user to write a report and then rejects it. The panel also
 * linked the upstream author's profile and site, which belong to a different
 * project.
 *
 * So this is deliberately small: one channel that actually works. The feedback
 * form itself has been removed rather than left in the tree — a provider that
 * mounts, listens for events and can still open a dialog for a feature that
 * cannot submit is a trap, not a placeholder.
 */
import {MessageSquareText} from '../../shared/icons'

/**
 * The support group for this build.
 *
 * Kept as a constant rather than a setting: it is the one contact point a user
 * has, so it must not depend on anything that could fail to load.
 */
const SUPPORT_GROUP = '418363567'

export function SupportLinks() {
  return (
    <section className="settings-group" aria-labelledby="settings-support">
      <h3 id="settings-support">反馈与支持</h3>
      <div className="settings-group-body">
        <button
          type="button"
          className="settings-card settings-navigation support-group-entry"
          onClick={() => {
            void navigator.clipboard?.writeText(SUPPORT_GROUP).catch(() => undefined)
          }}
        >
          <span className="settings-icon">
            <MessageSquareText size={20} />
          </span>
          <span>
            <strong>QQ 群 {SUPPORT_GROUP}</strong>
            <small>点击复制群号 · 问题反馈与使用交流</small>
          </span>
        </button>
      </div>
    </section>
  )
}
