// Build a genuinely portable Windows directory from a Tauri Windows build.
//
// `vidless-desktop.exe` is self-contained apart from the WebView2 runtime
// already installed by Windows/Edge. The unpacked directory keeps the
// executable and its bundled resources together so updates never replace an
// unrelated single exe in the user's Downloads folder.
import {createHash} from 'node:crypto'
import {copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync} from 'node:fs'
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
const single = join(output, `Vidless_${version}_portable.exe`)
mkdirSync(output, {recursive: true})
rmSync(staging, {recursive: true, force: true})
rmSync(join(output, name), {recursive: true, force: true})
mkdirSync(folder, {recursive: true})
copyFileSync(source, join(folder, `Vidless_${version}_portable.exe`))
copyFileSync(source, single)
copyFileSync(join(root, 'README.md'), join(folder, 'README.md'))
copyFileSync(join(root, 'LICENSE'), join(folder, 'LICENSE'))

// Tauri's main binary embeds the frontend, Rust std and Tauri plugins. Cargo's
// `bilimusic_lib.dll` and `WebView2Loader.dll` side files are not linked by the
// exe: copying them made the folder look like it needed the DLL to start and
// confused updates. The WebView2 runtime is installed by Windows or by the
// NSIS setup's embedded bootstrapper; the portable exe reports its absence
// with a visible dialog.

rmSync(zip, {force: true})
// 7z avoids PowerShell's Archive helper, which holds each large input file
// open for the whole run; Windows then reports a false "file in use" error
// when the previously built executable is still starting. The archive keeps a
// single top-level directory so extracting never scatters loose files.
const sevenZip = process.env.SEVEN_ZIP || 'C:\\Program Files\\7-Zip\\7z.exe'
const archive = spawnSync(sevenZip, ['a', '-tzip', '-mx=9', zip, name], {cwd: staging, stdio: 'inherit'})
if (archive.status !== 0) process.exit(archive.status ?? 1)

rmSync(join(output, name), {recursive: true, force: true})
renameSync(folder, join(output, name))
rmSync(staging, {recursive: true, force: true})

const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex')
console.log(`Portable directory: ${join(output, name)}`)
console.log(`Portable archive:   ${zip}`)
console.log(`${sha(zip)}  ${name}.zip  (${statSync(zip).size} bytes)`)
console.log(`${sha(single)}  Vidless_${version}_portable.exe  (${statSync(single).size} bytes)`)
