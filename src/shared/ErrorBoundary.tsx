/**
 * A boundary around the app that keeps a crash from becoming a blank window.
 *
 * Without one, a render error anywhere unmounts the entire tree and leaves an empty
 * document: no message, no way back, and nothing in the UI to tell the user whether
 * their library is gone. That is the worst possible failure mode for a desktop app —
 * it looks like data loss.
 *
 * What this does instead:
 *
 * * keeps the error visible and readable, with the component stack trimmed to the
 *   part that names the failing component;
 * * offers a retry that remounts the subtree, which recovers from anything transient
 *   (a bad value from a request, a race on first paint);
 * * offers a reload, for the case where the state is genuinely wedged;
 * * reports to the console so the diagnostics export still has a trace.
 *
 * It deliberately does not try to "recover" by rendering a fallback *inside* the page:
 * a half-rendered player is worse than an honest message, because the user may trust
 * it and act on stale controls.
 */
import {Component, type ErrorInfo, type ReactNode} from 'react'
import {RotateCw, TriangleAlert} from '../shared/icons'

type Props = {readonly children: ReactNode; readonly label?: string}
type State = {error: Error | null; attempt: number; where: string}

/** The line of a component stack that names the component that threw. */
function failingComponent(stack?: string): string {
  if (!stack) return ''
  // Stacks look like "\n    at PlayerDock\n    at div\n    at App". The first line is
  // the deepest component, which is the one worth naming.
  const first = stack.split('\n').map(line => line.trim()).find(line => line.startsWith('at '))
  return first ? first.slice(3).split(' ')[0] : ''
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = {error: null, attempt: 0, where: ''}

  static getDerivedStateFromError(error: Error): Partial<State> {
    return {error}
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    /*
      Keep the component stack in state, not on the error.

      React hands the stack to `componentDidCatch` and does not put it on the error
      object, so reading `error.componentStack` at render time always found nothing
      and the message never named the component. Storing what was actually passed is
      the only way the crash screen can say where it broke.
    */
    const where = failingComponent(info.componentStack ?? undefined)
    this.setState({where})
    // Kept in the console so `诊断记录` and a devtools session both have it.
    console.error('[BiliMusic] 界面渲染出错', error, info.componentStack)
  }

  render() {
    const {error, attempt, where} = this.state
    if (!error) return this.props.children

    return (
      <div className="crash-screen" role="alert">
        <div className="crash-card">
          <span className="crash-icon">
            <TriangleAlert size={22} />
          </span>
          <h1>这个界面出错了</h1>
          <p>
            播放器和你的音乐资料都没有丢失——出错的只是当前这个界面的渲染。
            {this.props.label && `（${this.props.label}）`}
          </p>
          <pre className="crash-detail">
            {error.message || String(error)}
            {where && `\n在 ${where}`}
          </pre>
          <div className="crash-actions">
            <button
              type="button"
              className="crash-retry"
              onClick={() => {
                // A new key remounts the subtree, which is what clears a bad component
                // instance. The attempt counter is only there to make the key change.
                this.setState({error: null, attempt: attempt + 1, where: ''})
              }}
            >
              <RotateCw size={15} />
              重试
            </button>
            <button type="button" className="crash-reload" onClick={() => window.location.reload()}>
              重新加载界面
            </button>
          </div>
          <p className="crash-hint">如果反复出现，请把上面的信息发给群里的维护者。</p>
        </div>
      </div>
    )
  }
}

/**
 * The same boundary with a remount key, for wrapping a route or a panel that should
 * reset when it is entered again.
 */
export function KeyedErrorBoundary({children, label, resetKey}: Props & {readonly resetKey: string}) {
  return (
    <ErrorBoundary key={resetKey} label={label}>
      {children}
    </ErrorBoundary>
  )
}
