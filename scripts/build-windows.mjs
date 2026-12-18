// One Windows release build: NSIS setup EXE + portable ZIP. Nothing else.
//
//   npm run build:windows
//   npm run build:windows -- --output artifacts/release-0.1.1 --build 5
//
// Builds the desktop app once (Tauri release), bundles only the NSIS installer,
// copies it to the release folder (--output), then packages the extracted-
// folder ZIP with scripts/package-windows-portable.mjs. MSI and the loose
// single-file portable EXE are intentionally not produced. Release notes and
// the update manifest list just these two Windows downloads.
import {copyFileSync, existsSync, mkdirSync, readFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {spawnSync} from 'node:child_process'

const root = resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const option = name => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const output = resolve(option('--output') || join(root, 'artifacts', `release-${version}`))
const buildNumber = option('--build') || process.env.BILIMUSIC_BUILD_NUMBER || '1'
const target = resolve(option('--target') || join(root, 'src-tauri', 'target', 'release'))
const skipCompile = args.includes('--skip-compile')
const bundles = join(root, 'src-tauri', 'target', 'release', 'bundle')
const nsis = join(bundles, 'nsis', `Vidless_${version}_x64-setup.exe`)

function run(command, commandArgs, env = process.env) {
  const result = spawnSync(command, commandArgs, {cwd: root, env, stdio: 'inherit', shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(command)})
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

if (!skipCompile) {
  // scripts/tauri.mjs forwards BILIMUSIC_BUILD_NUMBER to the Rust build; only
  // the NSIS target is bundled here. Do not pass `--bundles nsis msi`.
  //
  // On some Windows machines the bundled Tauri CLI reports a spurious
  // "file in use (os error 32)" after makensis has already written a complete
  // installer (the same output bundles cleanly with `tauri bundle --bundles
  // nsis` immediately afterwards). Compile the app and generate the NSIS script
  // with `--no-bundle`, then run the bundle-only step so a transient lock in the
  // combined command cannot break a multi-minute release build. --skip-compile
  // is the recovery path when the release exe already contains this build.
  const env = {...process.env, BILIMUSIC_BUILD_NUMBER: buildNumber, TAURI_BILIMUSIC_BUILD_NUMBER: buildNumber}
  run(process.execPath, [join(root, 'scripts', 'tauri.mjs'), 'build', '--no-bundle'], env)
  run(process.execPath, [join(root, 'scripts', 'tauri.mjs'), 'bundle', '--bundles', 'nsis'], env)
}
if (skipCompile) {
  const env = {...process.env, BILIMUSIC_BUILD_NUMBER: buildNumber, TAURI_BILIMUSIC_BUILD_NUMBER: buildNumber}
  // Fast path: reuse the compiled release exe/installer script and only redo
  // the NSIS packaging, so a late packaging-script fix does not need Rust to
  // recompile. If no installer script exists this still creates it from the
  // existing binary.
  run(process.execPath, [join(root, 'scripts', 'tauri.mjs'), 'bundle', '--bundles', 'nsis'], env)
}
if (!existsSync(nsis)) {
  console.error(`Missing NSIS installer: ${nsis}`)
  process.exit(1)
}
if (!existsSync(join(target, 'vidless-desktop.exe'))) {
  console.error(`Missing Windows executable: ${join(target, 'vidless-desktop.exe')}`)
  process.exit(1)
}
mkdirSync(output, {recursive: true})
copyFileSync(nsis, join(output, `Vidless_${version}_x64-setup.exe`))
run(process.execPath, [join(root, 'scripts', 'package-windows-portable.mjs'), target, output])
console.log('Windows deliverables (2):')
console.log(`  ${join(output, `Vidless_${version}_x64-setup.exe`)}`)
console.log(`  ${join(output, `Vidless_${version}_portable_windows_x64.zip`)}`)
