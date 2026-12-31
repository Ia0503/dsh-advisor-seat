/**
 * Build and contract verification for the delivered directory.
 *
 * Checks the bundle manifest, host/client artifacts, the classic-script
 * module-loader contract, and that the client factory registers exactly the
 * two advisor entries without side effects before materialization.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(import.meta.url)
const failures = []
let checks = 0

function check(name, condition, detail = '') {
  checks += 1
  if (condition) {
    console.log(`  ok  ${name}`)
    return
  }
  failures.push(`${name}${detail.length > 0 ? ` — ${detail}` : ''}`)
  console.log(`  FAIL ${name}${detail.length > 0 ? ` — ${detail}` : ''}`)
}

function syntaxCheck(file) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' })
    return true
  } catch (error) {
    return error.stderr?.toString() ?? String(error)
  }
}

const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
console.log('package')
check('name is the module-table id', pkg.name === 'dsh-advisor-seat', pkg.name)
check('declares DSH 0.4 engine range', pkg.engines?.dsh === '^0.4.0-alpha.1 || ^0.4.1-alpha.1', String(pkg.engines?.dsh))
check('peer packages match DSH 0.4.1-alpha.1', pkg.peerDependencies?.['@deepseek-ai/dsh-tools'] === '0.4.1-alpha.1'
  && pkg.peerDependencies?.['@deepseek-ai/schemastery'] === '3.21.1-alpha.1', JSON.stringify(pkg.peerDependencies))
check('bundle patch declared', pkg.dsh?.bundle?.patch === './cordis.patch.yml')
check('client platform is web', pkg.dsh?.client?.platform === 'web')
check('client half exported', pkg.exports?.['./client'] === './client-dist/client.js')
check('native metadata exported', pkg.exports?.['./locale/*.json'] !== undefined && pkg.exports?.['./icon'] !== undefined)
for (const required of ['lib', 'client-dist', 'locale', 'docs', 'cordis.patch.yml', 'README.md', 'LICENSE', 'NOTICE', 'icon.svg']) {
  check(`files lists ${required}`, pkg.files.includes(required))
}

console.log('artifacts')
const hostFile = join(root, 'lib', 'index.js')
const clientFile = join(root, 'client-dist', 'client.js')
for (const file of [hostFile, clientFile]) {
  const info = await stat(file)
  check(`${file.replace(root, '.')} exists and is non-empty`, info.size > 0, `${info.size} bytes`)
}
const hostSyntax = syntaxCheck(hostFile)
check('host bundle parses as a module', hostSyntax === true, String(hostSyntax))
const clientSyntax = syntaxCheck(clientFile)
check('client bundle parses as a classic script', clientSyntax === true, String(clientSyntax))

const manifest = JSON.parse(await readFile(join(root, 'lib', 'build-manifest.json'), 'utf8'))
const clientSource = await readFile(clientFile, 'utf8')
check('build manifest records the client hash', manifest.client.sha256_16 === createHash('sha256').update(clientSource).digest('hex').slice(0, 16))
check('build manifest version matches package.json', manifest.version === pkg.version)

console.log('client module contract')
let loadCalls = 0
let definition = null
const sandbox = {
  window: {
    __ModuleLoader__: {
      load(candidate) {
        loadCalls += 1
        definition = candidate
      },
    },
  },
  console: { warn() {}, error() {}, log() {} },
  setTimeout,
  clearTimeout,
}
vm.runInNewContext(clientSource, sandbox, { filename: 'client-dist/client.js' })
check('registers exactly one loader factory', loadCalls === 1, String(loadCalls))
check('factory id equals the package name', definition?.id === pkg.name, definition?.id)
check('factory is a function', typeof definition?.factory === 'function')

const baseline = new Set(['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'])
let moduleInit = 0
const fakeRequire = (specifier) => {
  moduleInit += 1
  if (baseline.has(specifier) || specifier === 'react') return require(specifier)
  throw new Error(`client bundle required a non-baseline module: ${specifier}`)
}
const plugin = definition.factory(fakeRequire)
check('factory returns a plugin object', plugin !== null && typeof plugin === 'object')
check('plugin declares inject', Array.isArray(plugin.inject) && plugin.inject.includes('slots') && plugin.inject.includes('commandUi'), JSON.stringify(plugin.inject))
check('client inject uses colon associated service keys', plugin.inject.includes('remote:models')
  && plugin.inject.includes('remote:commands') && !plugin.inject.includes('remote.models')
  && !plugin.inject.includes('remote.commands') && !plugin.inject.includes('remote.session'), JSON.stringify(plugin.inject))
check('plugin declares apply', typeof plugin.apply === 'function')
check('module init only required baseline modules', moduleInit > 0)

const seen = { slots: [], decorations: [], dictionaries: [], effects: [] }
const createScope = () => ({
  effect(fn) {
    const disposer = fn()
    seen.effects.push(disposer)
    return disposer ?? (() => {})
  },
  slots: {
    inject(owner, factory) {
      seen.slots.push({ owner })
      return factory()
    },
    register(options, component) {
      seen.slots.push({ options, component })
      check(`slot ${options.name} registers a component`, typeof component === 'function')
      return () => {}
    },
  },
  commandUi: {
    decorate(decoration) {
      seen.decorations.push(decoration)
      return () => {}
    },
  },
  sessions: {
    binding() { return { session: { projections: { faceOf: () => ({ getSnapshot: () => null }) } } } },
    scope() { return {} },
    subagentAddress() { return undefined },
  },
  remote: {
    models: { catalog: async () => ({ ok: true, value: { groups: [{ id: 'p', name: 'P', models: [{ id: 'm', name: 'M' }] }] } }) },
    commands: { execute: async () => ({ ok: true, value: { result: { kind: 'success' } } }) },
  },
})
const scope = createScope()
const ctx = {
  effect(fn) { const disposer = fn(); seen.effects.push(disposer); return disposer ?? (() => {}) },
  locale: {
    register(ns, dictionaries) { seen.dictionaries.push({ ns, dictionaries }); check('registers zh and en dictionaries', typeof dictionaries.zh === 'object' && typeof dictionaries.en === 'object'); return () => {} },
    bind() { return (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key) },
  },
  sessions: scope.sessions,
  remote: scope.remote,
  commandUi: scope.commandUi,
  inject(_keys, callback) { callback(scope) },
}
plugin.apply(ctx)
check('registers one model-menu row', seen.slots.filter(entry => entry.options?.name === 'conversation.input.model.options').length === 1)
check('registers one picker overlay entry', seen.slots.filter(entry => entry.options?.name === 'conversation.input.overlay').length === 1)
check('decorates the host /advisor command', seen.decorations.length === 1 && seen.decorations[0].name === 'advisor')
check('decoration is a client-side action', seen.decorations[0]?.ui?.kind === 'action' && typeof seen.decorations[0]?.ui?.run === 'function')
check('no custom overlay or shell replacement registered', !seen.slots.some(entry => entry.options?.name?.startsWith('shell.')))

console.log('cordis patch')
const patch = await readFile(join(root, 'cordis.patch.yml'), 'utf8')
check('patch inserts the advisor row', /id:\s*advisor-seat/.test(patch) && /name:\s*dsh-advisor-seat/.test(patch))
for (const key of ['defaultEnabled', 'maxTranscriptChars', 'maxOutputTokens', 'timeoutMs', 'redaction', 'usageJournal', 'teamSync', 'images', 'maxImages']) {
  check(`patch config includes ${key}`, new RegExp(`^\\s*${key}:`, 'm').test(patch))
}

console.log('')
if (failures.length > 0) {
  console.error(`${failures.length} of ${checks} checks failed:`)
  for (const failure of failures) console.error(` - ${failure}`)
  process.exitCode = 1
} else {
  console.log(`ALL ${checks} CHECKS PASSED`)
}
