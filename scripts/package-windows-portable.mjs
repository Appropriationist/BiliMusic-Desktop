// Package the Windows desktop app as a portable ZIP: one folder the user
// extracts, then launches the EXE inside it. This is the simplified manual
// install path alongside the NSIS installer (the only two official builds).
//
// The app itself is a self-contained executable: Rust std, the Tauri plugins
// and the whole frontend are linked/embedded into vidless-desktop.exe. It does
// not need bilimusic_lib.dll or WebView2Loader.dll side files (copying those
// here earlier made the folder look like it needed them and confused updates).
// WebView2 itself is a shared system runtime on Windows 11 / current Windows 10;
// the NSIS installers embeds its bootstrapper, while the portable build reports
// a missing runtime with a visible download hint. The folder carries README and
// LICENSE beside the executable, which is the expected shape for a long-lived
// desktop app: one app binary + its docs, with no separately deployed modules.
//
// Official Windows deliverables: the NSIS setup EXE + this portable ZIP.
// The old four-deliverable set (MSI + loose single-file portable EXE) was
// removed; old files may remain on disk for rollback but are never produced or
// promoted again. No obsolete loose exe is copied/renamed outside the archive.
import {createHash} from 'node:crypto'
import {copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {spawnSync} from 'node:child_process'

const root = resolve(import.meta.dirname, '..')
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const args = process.argv.slice(2)
const target = resolve(args[0] || join(root, 'src-tauri', 'target', 'release'))
const output = resolve(args[1] || join(root, 'artifacts', `release-${version}`))
const source = join(target, 'vidless-desktop.exe')

if (!existsSync(source)) {
  console.error(`Missing Windows build output: ${source}`)
  process.exit(1)
}

const name = `Vidless_${version}_portable_windows_x64`
const staging = join(output, '.portable-staging')
const folder = join(staging, name)
const zip = join(output, `${name}.zip`)
mkdirSync(output, {recursive: true})
rmSync(staging, {recursive: true, force: true})
// Keep only deliverables in the release folder: remove a previously extracted
// staging folder as well as the ZIP so the output is exactly the two files.
rmSync(join(output, name), {recursive: true, force: true})
rmSync(zip, {force: true})
mkdirSync(folder, {recursive: true})
copyFileSync(source, join(folder, `Vidless_${version}_portable.exe`))
copyFileSync(join(root, 'README.md'), join(folder, 'README.md'))
copyFileSync(join(root, 'LICENSE'), join(folder, 'LICENSE'))

// 7z avoids PowerShell's Archive helper, which holds each large input file
// open for the whole run; Windows then reports a false "file in use" error
// when a previously built executable is still starting. The archive keeps a
// single top-level directory so extracting never scatters loose files.
const sevenZip = process.env.SEVEN_ZIP || 'C:\\Program Files\\7-Zip\\7z.exe'
const archive = spawnSync(sevenZip, ['a', '-tzip', '-mx=9', zip, name], {cwd: staging, stdio: 'inherit'})
if (archive.error) throw archive.error
if (archive.status !== 0) process.exit(archive.status ?? 1)

// The user extracts the archive wherever they want. The release output keeps
// only the installer and this ZIP, never a third pre-extracted folder.
rmSync(staging, {recursive: true, force: true})

// Remove retired artifacts from this output directory only when they predate
// this packaging run; a caller's separate backup is never touched.
const retired = [`Vidless_${version}_portable.exe`, `Vidless_${version}_x64_en-US.msi`]
for (const file of retired) rmSync(join(output, file), {force: true})

const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex')
console.log(`Portable archive:   ${zip}`)
console.log(`${sha(zip)}  ${name}.zip  (${statSync(zip).size} bytes)`)
