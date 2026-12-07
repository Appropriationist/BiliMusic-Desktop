/**
 * Actions the tray panel can request.
 *
 * Mirrors the Rust `Action` enum in `tray_player.rs`. Kept in one place so both
 * faces of the panel send the same shapes and a typo is a type error rather
 * than a silently ignored click.
 */
export type Action =
  | {action: 'dismiss'}
  | {action: 'show'}
  | {action: 'quit'}
  | {action: 'previous'}
  | {action: 'toggle'}
  | {action: 'next'}
  | {action: 'volume'; value: number}
  | {action: 'playbackMode'}
  | {action: 'floatingLyrics'}
  | {action: 'settings'}

/** Which face the panel renders. */
export type TrayMode = 'card' | 'menu'
