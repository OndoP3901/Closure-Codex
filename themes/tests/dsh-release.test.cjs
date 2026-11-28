const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const repo = path.resolve(__dirname, '../..')
const packages = ['themes/dsh', 'shared/plugins/dsh-closure-companion-bridge']
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'))

test('both DSH package manifests match the desktop release', () => {
  const { version } = readJson(path.join(repo, 'tauri/tauri.conf.json'))
  for (const pkg of packages) {
    assert.equal(readJson(path.join(repo, pkg, 'package.json')).version, version, pkg)
  }
})

test('the release packer updates both manifests before npm names either tarball', { skip: process.platform !== 'win32' }, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh release '))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const version = '0.12.0-rc.1'
  fs.mkdirSync(path.join(root, 'tauri'))
  fs.writeFileSync(path.join(root, 'tauri/tauri.conf.json'), JSON.stringify({ version }))
  fs.mkdirSync(path.join(root, 'scripts'))
  const script = path.join(root, 'scripts/Pack-DshPlugins.ps1')
  fs.copyFileSync(path.join(repo, '启动/Pack-DshPlugins.ps1'), script)
  for (const pkg of packages) {
    const { name } = readJson(path.join(repo, pkg, 'package.json'))
    fs.mkdirSync(path.join(root, pkg), { recursive: true })
    fs.writeFileSync(path.join(root, pkg, 'package.json'), JSON.stringify({ name, version: '0.0.1' }))
  }
  const out = path.join(root, 'packed plugins')
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', script, '-Destination', out], { stdio: 'pipe' })
  assert.equal(fs.readdirSync(out).length, packages.length)
  for (const pkg of packages) {
    const manifest = readJson(path.join(root, pkg, 'package.json'))
    assert.equal(manifest.version, version)
    const tgz = path.join(out, manifest.name + '-' + version + '.tgz')
    const contents = execFileSync('tar.exe', ['-xOf', tgz, 'package/package.json'], { encoding: 'utf8' })
    assert.deepEqual(JSON.parse(contents), manifest)
  }
})
