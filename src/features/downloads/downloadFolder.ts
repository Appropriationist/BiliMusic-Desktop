/**
 * Opening the downloads folder, with a remembered answer.
 *
 * The same contract as the close dialog: ask once, remember the answer, and offer
 * a way back in settings. Asking every time is noise; never asking means a user
 * who once said "no" can never open it again.
 */
const STORAGE_KEY = 'bilimusic-open-folder-remember'

type Remembered = 'always' | 'never' | null

function read(): Remembered {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    return value === 'always' || value === 'never' ? value : null
  } catch {
    return null
  }
}

function write(value: Exclude<Remembered, null>) {
  try {
    localStorage.setItem(STORAGE_KEY, value)
  } catch {
    /* the answer still applies to this session */
  }
}

/** Forget the answer so the dialog asks again. */
export function forgetFolderChoice() {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    /* ignore */
  }
}

/** The remembered answer, for the settings row to display. */
export const folderChoice = read

/**
 * Resolve whether to open the folder now.
 *
 * Returns `true` when the caller should go ahead. A remembered "never" answers
 * false without a dialog; a remembered "always" answers true.
 */
export function confirmOpenFolder(): Promise<boolean> {
  const remembered = read()
  if (remembered === 'always') return Promise.resolve(true)
  if (remembered === 'never') return Promise.resolve(false)
  return new Promise(resolve => {
    // A tiny imperative dialog keeps this usable from any caller without adding
    // a modal root to the tree.
    const host = document.createElement('div')
    host.className = 'folder-confirm-backdrop'
    const dialog = document.createElement('div')
    dialog.className = 'folder-confirm'
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-modal', 'true')
    dialog.setAttribute('aria-labelledby', 'folder-confirm-title')
    const title = document.createElement('h2')
    title.id = 'folder-confirm-title'
    title.textContent = '打开下载文件夹？'
    const description = document.createElement('p')
    description.textContent = '会在系统的文件管理器里打开下载目录。'
    const rememberLabel = document.createElement('label')
    rememberLabel.className = 'folder-confirm-remember'
    const rememberInput = document.createElement('input')
    rememberInput.type = 'checkbox'
    rememberInput.id = 'folder-confirm-remember'
    const rememberText = document.createElement('span')
    rememberText.textContent = '记住我的选择，以后直接打开'
    rememberLabel.append(rememberInput, rememberText)
    const actions = document.createElement('div')
    actions.className = 'folder-confirm-actions'
    const cancel = document.createElement('button')
    cancel.type = 'button'
    cancel.className = 'folder-confirm-cancel'
    cancel.textContent = '取消'
    const open = document.createElement('button')
    open.type = 'button'
    open.className = 'folder-confirm-ok'
    open.textContent = '打开'
    actions.append(cancel, open)
    dialog.append(title, description, rememberLabel, actions)
    host.append(dialog)
    const finish = (result: boolean) => {
      const remember = host.querySelector<HTMLInputElement>('#folder-confirm-remember')?.checked
      if (remember) write(result ? 'always' : 'never')
      host.remove()
      document.removeEventListener('keydown', onKey)
      resolve(result)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') finish(false)
    }
    host.querySelector('.folder-confirm-cancel')?.addEventListener('click', () => finish(false))
    host.querySelector('.folder-confirm-ok')?.addEventListener('click', () => finish(true))
    host.addEventListener('mousedown', event => {
      if (event.target === host) finish(false)
    })
    document.addEventListener('keydown', onKey)
    document.body.appendChild(host)
    host.querySelector<HTMLButtonElement>('.folder-confirm-ok')?.focus()
  })
}
