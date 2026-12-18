import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

const text = path => readFileSync(path, 'utf8')
const sevenZip = process.env.SEVEN_ZIP || 'C:\\Program Files\\7-Zip\\7z.exe'

test('Windows official downloads are only the NSIS installer EXE and the portable folder ZIP', () => {
  const pkg = JSON.parse(text('package.json'))
  assert.equal(pkg.scripts['build:windows'], 'node scripts/build-windows.mjs')
  const build = text('scripts/build-windows.mjs')
  // Only NSIS is bundled, never NSI + MSI in one build command.
  assert.match(build, /'scripts', 'tauri\.mjs'\), 'build', '--no-bundle'\]/)
  assert.match(build, /'scripts', 'tauri\.mjs'\), 'bundle', '--bundles', 'nsis'\]/)
  assert.doesNotMatch(build, /'--bundles',\s*'nsis msi'|'--bundles',\s*'nsis',\s*'msi'/)
  assert.match(build, /Windows deliverables \(2\):/)
  const portable = text('scripts/package-windows-portable.mjs')
  // The standalone single-file EXE is no longer emitted; only the folder ZIP.
  assert.doesNotMatch(portable, /const single =/)
  assert.doesNotMatch(portable, /copyFileSync\(source, single\)/)
  assert.doesNotMatch(portable, /Portable directory: \$\{join\(output, name\)\}\s*\n/)
  assert.match(portable, /const retired = \[`Vidless_\$\{version\}_portable\.exe`, `Vidless_\$\{version\}_x64_en-US\.msi`\]/)
  assert.match(portable, /for \(const file of retired\) rmSync\(join\(output, file\), \{force: true\}\)/)
  // Folders/extracted apps must not include DLL "modules": the Rust/Tauri binary is self-contained.
  const portableCode = portable.replace(/\/\/.*$/gm, '')
  assert.doesNotMatch(portableCode, /bilimusic_lib\.dll|WebView2Loader\.dll/)
  assert.match(portableCode, /copyFileSync\(source, join\(folder, `Vidless_\$\{version\}_portable\.exe`\)\)/)
  assert.doesNotMatch(portableCode, /renameSync\(folder, join\(output, name\)\)/)
})

test('README and release notes present exactly two Windows download rows and explain single-EXE architecture plainly', () => {
  const readme = text('README.md')
  const windows = readme.slice(readme.indexOf('### Windows x64'), readme.indexOf('### Android 手机'))
  assert.equal((windows.match(/^\| \[`Vidless_[^\]]+`\]/gm) ?? []).length, 2)
  assert.match(windows, /Vidless_0\.1\.1_x64-setup\.exe/)
  assert.match(windows, /Vidless_0\.1\.1_portable_windows_x64\.zip/)
  assert.doesNotMatch(windows, /x64_en-US\.msi|download\/v0\.1\.1\/Vidless_0\.1\.1_portable\.exe/)
  assert.match(windows, /免安装|绿色版/)
  assert.match(readme, /应用程序本身就是一个 EXE/)
  assert.match(readme, /不存在需要一起启动的外部模块/)
  // Release notes should not advertise the retired MSI or loose exe as downloads.
  const release = text('docs/releases/0.1.1.md')
  const downloads = release.slice(release.indexOf('完整下载页'), release.indexOf('Windows 安装包未进行商业代码签名'))
  assert.doesNotMatch(downloads, /x64_en-US\.msi|单文件便携版|MSI 安装包/)
  assert.match(downloads, /Windows x64 安装版（EXE）/)
  assert.match(downloads, /Windows x64 免安装版（ZIP）/)
})

test('portable packager produces only one ZIP and removes loose/retired outputs while keeping the extracted folder', () => {
  let work
  try {
    work = mkdtempSync(join(tmpdir(), 'vidless-portable-test-'))
  } catch {
    // Some constrained harness temp directories are not mkdtemp-able; use a
    // unique folder beside the tests and remove it in finally.
    work = mkdtempSync(join(process.cwd(), '.portable-test-'))
  }
  try {
    const target = join(work, 'target')
    const output = join(work, 'out')
    mkdirSync(target, {recursive: true})
    mkdirSync(output, {recursive: true})
    writeFileSync(join(target, 'vidless-desktop.exe'), Buffer.alloc(2048, 7))
    const version = JSON.parse(text('package.json')).version
    // Pretend a previous build left the old MSI, loose EXE, and an unpacked folder.
    writeFileSync(join(output, `Vidless_${version}_x64_en-US.msi`), 'old msi')
    writeFileSync(join(output, `Vidless_${version}_portable.exe`), 'old loose exe')
    mkdirSync(join(output, `Vidless_${version}_portable_windows_x64`), {recursive: true})
    writeFileSync(join(output, `Vidless_${version}_portable_windows_x64`, 'stale.txt'), 'stale')
    execFileSync(process.execPath, ['scripts/package-windows-portable.mjs', target, output], {stdio: 'pipe'})
    const expectedZip = join(output, `Vidless_${version}_portable_windows_x64.zip`)
    assert.ok(existsSync(expectedZip), 'portable zip exists')
    assert.equal(existsSync(join(output, `Vidless_${version}_portable_windows_x64`)), false, 'release folder does not retain a third pre-extracted folder')
    assert.equal(existsSync(join(output, `Vidless_${version}_portable.exe`)), false, 'loose single exe is not produced nor left behind')
    if (version === '0.1.1') assert.equal(existsSync(join(output, `Vidless_${version}_x64_en-US.msi`)), false, 'retired MSI removed from output')
    assert.equal(existsSync(join(output, '.portable-staging')), false, 'staging folder cleaned')
    if (existsSync(sevenZip)) {
      const listing = execFileSync(sevenZip, ['l', '-ba', expectedZip], {encoding: 'utf8'})
      assert.match(listing, new RegExp(`Vidless_${version}_portable_windows_x64\\\\Vidless_${version}_portable\\.exe`))
      assert.match(listing, new RegExp(`Vidless_${version}_portable_windows_x64\\\\README\\.md`))
      assert.match(listing, new RegExp(`Vidless_${version}_portable_windows_x64\\\\LICENSE`))
      assert.doesNotMatch(listing, /\.msi\b/)
      assert.doesNotMatch(listing, /\.dll\b/i)
      // Extract the archive and verify its single top-level folder carries the
      // launcher and docs, mirroring the user's unzip-then-run path.
      const unpacked = join(work, 'unpacked')
      mkdirSync(unpacked)
      execFileSync(sevenZip, ['x', expectedZip, `-o${unpacked}`, '-y'], {stdio: 'pipe'})
      const appFolder = join(unpacked, `Vidless_${version}_portable_windows_x64`)
      assert.ok(existsSync(join(appFolder, `Vidless_${version}_portable.exe`)), 'zipped exe inside the app folder')
      assert.ok(existsSync(join(appFolder, 'README.md')))
      assert.ok(existsSync(join(appFolder, 'LICENSE')))
      assert.deepEqual(readdirSync(unpacked), [`Vidless_${version}_portable_windows_x64`])
    }
  } finally {
    rmSync(work, {recursive: true, force: true})
  }
})

test('Windows release manifest and published artifacts expose one installer, not MSI or a loose portable executable', () => {
  const manifest = JSON.parse(readFileSync('updates/manifest.json', 'utf8').replace(/^\uFEFF/, ''))
  const windows = manifest.platforms.find(item => item.id === 'windows')
  assert.equal(windows.version, '0.1.1')
  assert.ok(windows.build >= 5, `expected Windows build5+, got ${windows.build}`)
  assert.equal(windows.file, 'Vidless_0.1.1_x64-setup.exe')
  const release = text('docs/releases/0.1.1.md')
  const table = release.slice(release.indexOf('## 校验'), release.indexOf('更新清单见'))
  assert.equal((table.match(/`Vidless_0\.1\.1_x64-[^`]+`/g) ?? []).length, 1, 'only the NSIS setup is listed as an x64 installer')
  assert.doesNotMatch(table, /x64_en-US\.msi|Vidless_0\.1\.1_portable\.exe/)
})
