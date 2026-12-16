// Build a disposable source snapshot. Never rewrite the phone's generated app.
import {cp, mkdir, readFile, readdir, rm, symlink} from 'node:fs/promises'
import {readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {basename, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {androidLargeScreenTarget} from './android-target.mjs'
import {verifyFrontendBuild} from './verify-frontend-build.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const selected = androidLargeScreenTarget(process.argv.slice(2))
const workspace = join(root, 'artifacts/build/large-screen/source', selected.label)
const cache = process.env.CARGO_TARGET_DIR ? resolve(root, process.env.CARGO_TARGET_DIR) : join(root, 'artifacts/build/large-screen/cargo')
const env = {...process.env, CARGO_TARGET_DIR: cache}
const excluded = new Set(['.git', '.env', 'node_modules', 'target', 'gen', 'build', '.gradle', '.build', '.swiftpm', '.tauri', '.android-icons', '.ios-icons', '.DS_Store'])
function run(command, args) {
  // Windows cannot spawn npm.cmd without a shell; run it through cmd like the
  // other Android helper does. Passing the command as a single argument keeps
  // spaces in the workspace path intact.
  const result = spawnSync(command, args, {cwd: workspace, env, stdio: 'inherit', shell: process.platform === 'win32'})
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(`Build command failed (${result.status}): ${command}`)
}
await rm(workspace, {recursive: true, force: true})
await mkdir(workspace, {recursive: true})
for (const name of ['package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts', 'index.html', 'large-screen.html', 'src', 'src-tauri', 'native', 'public', 'assets', 'scripts', 'packages/plugin-sdk']) {
  await cp(join(root, name), join(workspace, name), {recursive: true, filter: path => !excluded.has(basename(path)) && !basename(path).startsWith('.env.')})
}
await symlink(join(root, 'node_modules'), join(workspace, 'node_modules'), 'dir')
run('node', ['scripts/mobile-version.mjs', 'large-screen'])
// Each Gradle ABI task starts Tauri with the platform configuration.
await cp(join(workspace, 'src-tauri/tauri.large-screen.conf.json'), join(workspace, 'src-tauri/tauri.android.conf.json'))
run('npm', ['run', 'tauri', '--', 'icon', 'assets/android/icon.json', '--output', 'src-tauri/.android-icons'])
run('npm', ['run', 'tauri', '--', 'android', 'init', '--ci', '--skip-targets-install'])
run('node', ['scripts/android-prepare.mjs', '--large-screen'])
const debug = selected.args.includes('--debug') || selected.args.includes('-d')
// Tauri's build script writes Kotlin into the generated project. A cached
// build from another snapshot can leave those files missing in this one.
for (const rust of selected.rust) {
  run('cargo', ['clean', '--manifest-path', 'src-tauri/Cargo.toml', '-p', 'tauri', '--target', rust, ...(debug ? [] : ['--release'])])
}
run('npm', ['run', 'tauri', '--', 'android', 'build', '--apk', '--target', ...selected.targets, ...selected.args])
const {edition, platform, target: browserTarget, files} = await verifyFrontendBuild(join(workspace, 'dist-large-screen'), 'large-screen', 'chrome66', 'android')
console.log(`${edition} · ${platform} · ${browserTarget} · ${Object.keys(files).length} assets verified`)
const {version} = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const outputs = join(workspace, 'src-tauri/gen/android/app/build/outputs/apk/universal', debug ? 'debug' : 'release')
const apks = (await readdir(outputs)).filter(name => name.endsWith('.apk'))
if (apks.length !== 1) throw new Error(`Expected one large-screen APK in ${outputs}`)
const apk = join(outputs, apks[0])
// `unzip` is not present on a stock Windows machine. Read the ZIP central
// directory directly so the same verification works on every platform.
const apkBytes = readFileSync(apk)
const entries = []
const endSignature = 0x06054b50
let end = apkBytes.length - 22
while (end >= Math.max(0, apkBytes.length - 65557) && apkBytes.readUInt32LE(end) !== endSignature) end--
if (end < 0) throw new Error('APK ZIP end record missing')
const entryCount = apkBytes.readUInt16LE(end + 10)
let cursor = apkBytes.readUInt32LE(end + 16)
for (let index = 0; index < entryCount; index++) {
  if (apkBytes.readUInt32LE(cursor) !== 0x02014b50) throw new Error('APK ZIP central directory is corrupt')
  const nameLength = apkBytes.readUInt16LE(cursor + 28)
  const extraLength = apkBytes.readUInt16LE(cursor + 30)
  const commentLength = apkBytes.readUInt16LE(cursor + 32)
  entries.push(apkBytes.toString('utf8', cursor + 46, cursor + 46 + nameLength))
  cursor += 46 + nameLength + extraLength + commentLength
}
const abis = new Set(entries.map(name => /^lib\/([^/]+)\/[^/]+\.so$/.exec(name)?.[1]).filter(Boolean))
if (abis.size !== selected.abis.length || !selected.abis.every(abi => entries.includes(`lib/${abi}/libbilimusic_lib.so`))) {
  throw new Error(`APK must contain exactly these native builds: ${selected.abis.join(', ')}`)
}
const destination = join(root, `artifacts/BiliMusic-${version}-Android-LargeScreen`)
await mkdir(destination, {recursive: true})
const target = join(destination, `BiliMusic_${version}_Android_LargeScreen_${selected.label}${debug ? '-debug' : '-unsigned'}.apk`)
await cp(apk, target)
console.log(`Large-screen APK: ${target}`)
