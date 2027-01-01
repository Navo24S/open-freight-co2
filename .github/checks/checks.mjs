#!/usr/bin/env node
/**
 * checks.mjs: checks that check the checks. Node only, no packages. Rules and how to pass: README.md beside this file.
 * Every repository has the same copy. Only config.json, planted-bugs.tsv and the property tests differ.
 *
 *   node .github/checks/checks.mjs change             # this branch: no new debt, no dead path, short agent rules
 *   node .github/checks/checks.mjs bugs [text]        # plant each bug of planted-bugs.tsv, a test must go red
 *   node .github/checks/checks.mjs random             # property tests here (PROPERTY_SEED, PROPERTY_RUNS)
 *   node .github/checks/checks.mjs dates              # `expires:` dates that passed
 *   node .github/checks/checks.mjs setup              # install what the tests need (config.json)
 *   node .github/checks/checks.mjs count              # the debt of the whole tree, for a report
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const VERSION = '1.0'
const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '../..')
const CONFIG = existsSync(join(HERE, 'config.json'))
  ? JSON.parse(readFileSync(join(HERE, 'config.json'), 'utf8'))
  : {}

const MAX_DAYS = 30
const DAY = 86_400_000
/** Bytes of a file that every agent session loads. */
const MAX_RULES = 16_384
const METRICS = ['any', 'untyped-query', 'untyped-def', 'temporary']
const HINT = {
  any: 'State the type, or use `unknown` and narrow it.',
  'untyped-query': 'State the rows you read: `(data ?? []) as Row[]`.',
  'untyped-def': 'Add the return type: `def f(...) -> str | None:`.',
  temporary: `Add \`expires: YYYY-MM-DD\` (at most ${MAX_DAYS} days ahead) to the comment, or remove the code now.`,
}
const NAMED = /\bdebt-ok:\s*\S/
const TEMPORARY =
  /\b(?:temporary|temporarily(?! (?:un|not |down|block|refus|clos))|remove (?:this|it|these|when|once|after)|delete (?:this|when|once|after)|until the (?:migration|backfill|deploy|release|cutover)|legacy shim|FIXME|HACK)\b/i
const EXPIRES = /\bexpires:\s*(\S+)/i
const CODE = /\.(?:ts|tsx|mts|mjs|js|jsx|py|sh|ya?ml|swift|astro)$/
const HASH = /\.(?:py|sh|ya?ml)$/
const SKIP =
  /(?:\.(?:test|spec|case|min|bundle)\.[cm]?[jt]sx?$|\.d\.ts$|(?:^|\/)(?:test_[^/]*|[^/]*_test)\.py$|(?:^|\/)(?:tests?|__fixtures__|fixtures|vendor|node_modules|dist|build)\/|^\.github\/checks\/)/

const say = (text) => process.stdout.write(`${text}\n`)
const ignored = (file) => (CONFIG.ignore ?? []).some((p) => file.startsWith(p))
const isSource = (file) => CODE.test(file) && !SKIP.test(file) && !ignored(file)
/** Line numbers for rising positions in one text, each counted from the one before. */
const counter = (text) => {
  let at = 0
  let line = 0
  return (to) => {
    for (; at < to; at++) if (text[at] === '\n') line++
    return line
  }
}
/** A line longer than this is data or generated code. */
const LONG_LINE = 2000

/** The code with its comments and strings replaced by spaces of the same length. */
export function bare(source) {
  const short = source.replace(new RegExp(`[^\\n]{${LONG_LINE},}`, 'g'), (m) =>
    ' '.repeat(m.length)
  )
  return short.replace(
    /\/\*[\s\S]*?\*\/|(?<![:\\])\/\/[^\n]*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g,
    (m) => (/^['"]/.test(m) ? m[0] + ' '.repeat(m.length - 2) + m[0] : m.replace(/[^\n]/g, ' '))
  )
}

/** The index after the bracket that closes the one at `at`. */
function closing(text, at) {
  const pairs = { '(': ')', '<': '>', '[': ']' }
  const open = text[at]
  let depth = 0
  for (let i = at; i < text.length; i++) {
    if (text[i] === open) depth++
    else if (text[i] === pairs[open] && text[i - 1] !== '=' && --depth === 0) return i + 1
  }
  return text.length
}

/** Where a Supabase read whose rows have no stated type starts. */
export function untypedQueries(source) {
  const text = bare(source)
  const out = []
  for (const m of text.matchAll(
    /\b[\w.]*(?:supabase|\bdb\b|admin|client)\w*(?:\([^()]*\))?\s*\.from\(\s*(['"])/gi
  )) {
    let at = closing(text, text.indexOf('(', m.index + m[0].lastIndexOf('.from')))
    let selects = false
    let typed = false
    for (;;) {
      const next = /^\s*\??\.\s*(\w+)\s*/.exec(text.slice(at, at + 200))
      if (!next) break
      at += next[0].length
      if (next[1] === 'select') selects = true
      if (next[1] === 'returns' || next[1] === 'overrideTypes') typed = true
      if (text[at] === '<') {
        typed = true
        at = closing(text, at)
      }
      if (text[at] === '(') at = closing(text, at)
    }
    if (typed || !selects || /head:\s*true/.test(text.slice(m.index, at))) continue
    if (/^[\s)]*(?:as|satisfies)\s/.test(text.slice(at, at + 40))) continue
    const before =
      /(?:const|let|var)\s+(\{[^{}]*\}|\w+)\s*(:[^=]+)?=\s*(?:\(?\s*await\s+)?\(?\s*$/.exec(
        text.slice(Math.max(0, m.index - 300), m.index)
      )
    if (before?.[2]) continue
    const name = before?.[1].startsWith('{')
      ? /\bdata\b(?:\s*:\s*(\w+))?/.exec(before[1])?.slice(0, 2)
      : before && [before[1], before[1]]
    const rows = name && (name[1] ?? 'data')
    // `(data ?? []) as Row[]` later in the same function states the type too.
    const rest = text.slice(at).split(/\n(?:export |async function |function |\}\n)/)[0]
    if (
      rows &&
      new RegExp(
        `\\b${rows}\\b[^;\\n]*\\bas\\s+(?!any\\b)|:\\s*[\\w<>[\\]| ]+=\\s*[^;\\n]*\\b${rows}\\b`
      ).test(rest)
    )
      continue
    out.push(m.index)
  }
  return out
}

function commentOf(line, file) {
  const s = line.trim()
  if (HASH.test(file)) return /(?:^|\s)#(.*)$/.exec(s)?.[1] ?? null
  if (s.startsWith('*') || s.startsWith('/*') || s.startsWith('<!--')) return s
  return /(?:^|\s)\/\/(.*)$/.exec(s)?.[1] ?? null
}

/** The date of an `expires:` tag, or why it is not usable. */
export function expiry(line, now) {
  const raw = EXPIRES.exec(line)?.[1]
  if (!raw) return null
  const day = raw.slice(0, 10)
  const at = Date.parse(`${day}T00:00:00Z`)
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    Number.isNaN(at) ||
    new Date(at).toISOString().slice(0, 10) !== day
  )
    return { fault: `expires: ${raw} is no date (YYYY-MM-DD)` }
  if (at > now + MAX_DAYS * DAY)
    return { fault: `expires: ${day} is more than ${MAX_DAYS} days ahead` }
  return { day }
}

export function findDebt(file, source, now = Date.now()) {
  if (!isSource(file)) return []
  const lines = source.split('\n')
  const out = []
  const add = (metric, i) => {
    const text = lines[i] ?? ''
    if (NAMED.test(text) || (i > 0 && NAMED.test(lines[i - 1]))) return
    out.push({ metric, line: i + 1, text: text.trim().slice(0, 140) })
  }
  lines.forEach((line, i) => {
    if (line.length > LONG_LINE) return
    const comment = commentOf(line, file)
    if (comment === null || !TEMPORARY.test(comment)) return
    // The date may stand on the next lines of the same comment.
    const block = [line]
    for (let k = i + 1; k < lines.length && k <= i + 4 && commentOf(lines[k], file) !== null; k++)
      block.push(lines[k])
    const e = expiry(block.join(' '), now)
    if (e === null || e.fault) add('temporary', i)
  })
  if (/\.(?:[cm]?ts|tsx|astro)$/.test(file)) {
    const anyLine = counter(source)
    const queryLine = counter(source)
    for (const m of bare(source).matchAll(
      /(?:[:<,|&(]\s*|\bas\s+|\bextends\s+|=>\s*|\bis\s+|^\s*type\s+\w+[^=\n]*=\s*)any\b(?=\s*(?:[,;)>|&=\]}\n[{]|$))/gm
    ))
      add('any', anyLine(m.index + m[0].length))
    for (const at of untypedQueries(source)) add('untyped-query', queryLine(at))
  }
  if (file.endsWith('.py')) {
    const defLine = counter(source)
    for (const m of source.matchAll(
      /^[ \t]*(?:async )?def \w+\s*\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*(->)?/gm
    ))
      if (!m[1]) add('untyped-def', defLine(m.index + m[0].length - m[0].trimStart().length))
  }
  return out
}

/** Metrics that grew over the whole change, each with the lines where it grew. */
export function grown(changes, now = Date.now()) {
  const seen = changes.map((c) => ({
    c,
    b: findDebt(c.file, c.before, now),
    a: findDebt(c.file, c.after, now),
  }))
  return METRICS.flatMap((metric) => {
    const of = (found) => found.filter((x) => x.metric === metric)
    const by = seen.reduce((n, s) => n + of(s.a).length - of(s.b).length, 0)
    if (by <= 0) return []
    const where = seen.flatMap(({ c, a, b }) => {
      if (of(a).length <= of(b).length) return []
      const old = of(b).map((x) => x.text)
      return of(a)
        .filter((x) => {
          const k = old.indexOf(x.text)
          if (k < 0) return true
          old.splice(k, 1)
          return false
        })
        .map((x) => `${c.file}:${x.line}  ${x.text}`)
    })
    return [{ metric, by, where }]
  })
}

/** Every passed date in the files. */
export function overdue(files, now = Date.now()) {
  const today = new Date(now).toISOString().slice(0, 10)
  return files.flatMap(({ file, source }) =>
    source.split('\n').flatMap((line, i) => {
      if (!isSource(file) || commentOf(line, file) === null) return []
      const e = expiry(line, now)
      return e?.day && e.day < today ? [`${file}:${i + 1} expired on ${e.day}`] : []
    })
  )
}

/** Relative links and repository paths in backticks that lead nowhere. `tree` is the set of files and folders. */
export function deadPaths(file, text, tree) {
  // A usual folder counts even when the repository has none: that path is dead too.
  const usual = ['docs', 'src', 'scripts', 'apps', 'packages', 'infra', 'tests', '.github']
  const tops = [...new Set([...usual, ...[...tree].filter((p) => !p.includes('/'))])].map((p) =>
    p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  )
  const path = new RegExp(
    `\`((?:${tops.join('|')})/[\\w./@+-]+\\.(?:tsx?|[mc]?js|mts|py|sh|md|ya?ml|json|sql|tsv|css|html|astro|swift|toml))(?::\\d+(?:-\\d+)?)?\``,
    'g'
  )
  const out = []
  let fenced = false
  text.split('\n').forEach((line, i) => {
    if (/^\s*(?:```|~~~)/.test(line)) fenced = !fenced
    if (fenced || /<!--\s*path-ok:\s*\S.*?-->/.test(line)) return
    for (const m of line
      .replace(/`[^`]*`/g, '``')
      .matchAll(/\[[^\]\n]*\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/g)) {
      let target = m[1].split('#')[0]
      try {
        target = decodeURIComponent(target)
      } catch {}
      if (!target || /^(?:[a-z][a-z+.-]*:|\/)/i.test(target)) continue
      const to = posix.join(posix.dirname(file), target).replace(/:\d+$/, '').replace(/\/$/, '')
      if (to !== '.' && !to.startsWith('..') && !tree.has(to))
        out.push(`${file}:${i + 1} link to ${target}`)
    }
    for (const m of line.matchAll(path))
      if (!tree.has(m[1])) out.push(`${file}:${i + 1} path ${m[1]}`)
  })
  return out
}

/** The source with the bug in it, or null when `old` is not exactly one line of it. */
export function plant(source, bug) {
  const lines = source.split('\n')
  const at = lines.flatMap((l, i) => (l.trim() === bug.old ? [i] : []))
  if (at.length !== 1) return null
  const line = lines[at[0]]
  lines[at[0]] = line.slice(0, line.length - line.trimStart().length) + bug.new
  return lines.join('\n')
}

export function parseCatalog(text) {
  const seen = new Set()
  return text.split('\n').flatMap((line, i) => {
    if (!line.trim() || line.startsWith('#')) return []
    const [id, file, old, next, test, ...rest] = line.split('\t')
    if (!test || !next || rest.length > 0)
      throw new Error(`planted-bugs.tsv:${i + 1}: five tab-separated columns are needed`)
    if (seen.has(id)) throw new Error(`planted-bugs.tsv:${i + 1}: the id ${id} is used twice`)
    if (old === next) throw new Error(`planted-bugs.tsv:${i + 1}: old and new are the same`)
    seen.add(id)
    return [{ id, file, old, new: next, test }]
  })
}

function git(...args) {
  const run = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 29 })
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr.trim()}`)
  return run.stdout
}
const list = (...args) =>
  git(...args, '-z')
    .split('\0')
    .filter(Boolean)
const read = (file) => (existsSync(join(ROOT, file)) ? readFileSync(join(ROOT, file), 'utf8') : '')
const tracked = () =>
  [...new Set([...list('ls-files'), ...list('ls-files', '--others', '--exclude-standard')])].filter(
    (f) => existsSync(join(ROOT, f))
  )

/** How a test file runs. config.json can name another command for an ending. */
export function commandFor(test) {
  const [, command] =
    Object.entries({
      '.py': 'python3 -m pytest -q -p no:cacheprovider',
      '.ts': 'bun test --timeout=120000',
      '.mts': 'bun test --timeout=120000',
      '.js': 'node --test',
      '.mjs': 'node --test',
      ...CONFIG.run,
    }).find(([ending]) => test.endsWith(ending)) ?? []
  if (!command) throw new Error(`no command for ${test}`)
  return [...command.split(' '), `./${test}`]
}

export function runTest(test, options = {}) {
  const [command, ...args] = commandFor(test)
  // A bug can turn a loop endless: a run past the limit is a failure, so the bug is caught.
  // `node --test` starts each file in a process of its own. The limit stops only the parent,
  // so the run gets its own process group and the whole group is stopped at the end.
  const run = spawnSync(command, args, {
    cwd: ROOT,
    stdio: 'ignore',
    timeout: 60_000,
    killSignal: 'SIGKILL',
    detached: true,
    ...options,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...CONFIG.env, ...options.env },
  })
  if (run.error?.code === 'ENOENT') throw new Error(`${command} is not installed`)
  try {
    process.kill(-run.pid, 'SIGKILL')
  } catch (error) {
    // ESRCH: nothing is left. EPERM: macOS says this for a group of ended processes.
    if (error.code !== 'ESRCH' && error.code !== 'EPERM') throw error
  }
  return run.status === 0
}

function judge(bug, green) {
  const path = join(ROOT, bug.file)
  if (!existsSync(path) || !existsSync(join(ROOT, bug.test))) return 'stale'
  const source = readFileSync(path, 'utf8')
  const broken = plant(source, bug)
  if (broken === null) return 'stale'
  if (!green.has(bug.test)) green.set(bug.test, runTest(bug.test))
  if (!green.get(bug.test)) return 'red-base'
  const restore = () => writeFileSync(path, source)
  const stop = () => {
    restore()
    process.exit(130)
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    writeFileSync(path, broken)
    return runTest(bug.test) ? 'survived' : 'caught'
  } finally {
    restore()
    process.removeListener('SIGINT', stop)
    process.removeListener('SIGTERM', stop)
  }
}

const COMMANDS = {
  change() {
    let bad = false
    const fail = (text) => {
      bad = true
      console.error(text)
    }
    let base = process.env.CHECKS_BASE?.trim()
    if (!base) {
      const ref = `origin/${CONFIG.base ?? 'main'}`
      base = git('merge-base', ref, 'HEAD').trim()
    }
    const inBase = new Set(list('ls-tree', '-r', '--name-only', base))
    const files = new Set([
      ...list('diff', '--name-only', '--no-renames', base),
      ...list('ls-files', '--others', '--exclude-standard'),
    ])
    const changes = [...files].filter(isSource).map((file) => ({
      file,
      before: inBase.has(file) ? git('show', `${base}:${file}`) : '',
      after: read(file),
    }))
    for (const g of grown(changes)) {
      fail(`✗ ${g.metric}: +${g.by} in this change. ${HINT[g.metric]}`)
      for (const w of g.where.slice(0, 20)) console.error(`    ${w}`)
      console.error(
        '  If it is right as it is: `debt-ok: <why>` in a comment on the line or the line above.'
      )
    }
    const { dead, long, documents } = docs()
    for (const d of dead)
      fail(`✗ ${d} does not exist. Correct it, or add \`<!-- path-ok: why -->\` on the line.`)
    for (const l of long)
      fail(`✗ ${l}. Move detail to another document and leave one line and a link.`)
    if (bad) return 1
    say(
      `✓ no new debt in ${changes.length} changed files, every path in ${documents} documents exists`
    )
    return 0
  },
  setup() {
    if (!CONFIG.setup) return 0
    return spawnSync(CONFIG.setup, { cwd: ROOT, stdio: 'inherit', shell: true }).status ?? 1
  },
  bugs(only) {
    const file = join(HERE, 'planted-bugs.tsv')
    if (!existsSync(file)) {
      say('no planted-bugs.tsv: this repository has no tests to judge yet')
      return 0
    }
    const bugs = parseCatalog(readFileSync(file, 'utf8')).filter(
      (b) => !only || b.id.includes(only)
    )
    if (bugs.length === 0) throw new Error('no row of planted-bugs.tsv matches')
    const green = new Map()
    const findings = []
    for (const bug of bugs) {
      const outcome = judge(bug, green)
      say(`${outcome === 'caught' ? '✓' : '✗'} ${outcome.padEnd(8)} ${bug.id}`)
      if (outcome !== 'caught')
        findings.push(`- **${outcome}** \`${bug.id}\`: \`${bug.file}\`, \`${bug.test}\``)
    }
    say(`${bugs.length - findings.length} of ${bugs.length} planted bugs caught`)
    if (process.env.CHECKS_REPORT)
      writeFileSync(process.env.CHECKS_REPORT, findings.map((f) => `${f}\n`).join(''))
    return findings.length > 0 ? 1 : 0
  },
  random() {
    const files = readdirSync(HERE).filter((f) =>
      /(?:\.property\.test\.[mc]?[jt]s|_property_test\.py)$/.test(f)
    )
    if (files.length === 0) say('no property test file')
    const red = files.filter(
      (f) => !runTest(`.github/checks/${f}`, { stdio: 'inherit', timeout: 300_000 })
    )
    for (const f of red) console.error(`✗ ${f}`)
    return red.length > 0 ? 1 : 0
  },
  dates() {
    const late = overdue(
      tracked()
        .filter(isSource)
        .map((file) => ({ file, source: read(file) }))
    )
    for (const l of late) say(`- ${l}`)
    return late.length > 0 ? 1 : 0
  },
  count() {
    const n = Object.fromEntries(METRICS.map((m) => [m, 0]))
    for (const file of tracked().filter(isSource))
      for (const d of findDebt(file, read(file))) n[d.metric]++
    const { dead, long, documents } = docs()
    say(JSON.stringify({ ...n, documents, dead: dead.length, long: long.length }))
    return 0
  },
}

/** CLAUDE.md, AGENTS.md, the other root documents and docs/, without the folders that config.json ignores. */
function docs() {
  const files = tracked()
  const tree = new Set(files)
  for (const f of files) for (let d = posix.dirname(f); d !== '.'; d = posix.dirname(d)) tree.add(d)
  const documents = files.filter((f) => /^(?:[^/]+|docs\/.+)\.md$/.test(f) && !ignored(f))
  return {
    documents: documents.length,
    dead: documents.flatMap((f) => deadPaths(f, read(f), tree)),
    long: ['CLAUDE.md', 'AGENTS.md'].flatMap((f) => {
      const size = Buffer.byteLength(read(f))
      return size > MAX_RULES ? [`${f} is ${size} bytes, the limit is ${MAX_RULES}`] : []
    }),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2)
  if (!Object.hasOwn(COMMANDS, command ?? '')) {
    console.error(`use: checks.mjs ${Object.keys(COMMANDS).join(' | ')}`)
    process.exit(2)
  }
  process.exit(COMMANDS[command](...args))
}
