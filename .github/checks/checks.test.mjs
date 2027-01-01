import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import {
  bare,
  deadPaths,
  expiry,
  findDebt,
  grown,
  overdue,
  parseCatalog,
  plant,
  runTest,
  untypedQueries,
} from './checks.mjs'

const NOW = Date.parse('2027-01-01T12:00:00Z')
const metrics = (file, source) => findDebt(file, source, NOW).map((d) => d.metric)

test('any is debt in code, not in a comment or a string', () => {
  assert.deepEqual(metrics('a.ts', 'const x: any = y as any\n'), ['any', 'any'])
  assert.deepEqual(
    metrics('a.ts', "// takes any, or: any\nconst s = 'x: any'\nconst any = 1\n"),
    []
  )
  assert.deepEqual(metrics('a.test.ts', 'const x: any = 1\n'), [])
})

test('a read needs a row type, a write or a count does not', () => {
  const read = "const { data } = await supabase.from('a').select('b')\n"
  assert.equal(untypedQueries(read).length, 1)
  assert.equal(untypedQueries(`${read}const rows = (data ?? []) as Row[]\n`).length, 0)
  assert.equal(untypedQueries("await db.from('a').insert({ b: 1 })\n").length, 0)
  assert.equal(
    untypedQueries("await db.from('a').select('*', { count: 'exact', head: true })\n").length,
    0
  )
})

test('a Python function needs a return type', () => {
  assert.deepEqual(metrics('a.py', 'def f(a, b=(1, 2)):\n    pass\ndef g(a) -> int:\n    pass\n'), [
    'untyped-def',
  ])
})

test('temporary code needs a date of at most 30 days', () => {
  assert.deepEqual(metrics('a.js', '// temporary: old name\n'), ['temporary'])
  assert.deepEqual(metrics('a.js', '// temporary: old name. expires: 2027-01-20\n'), [])
  assert.deepEqual(metrics('a.js', '// temporary: old name. expires: 2027-03-20\n'), ['temporary'])
  assert.deepEqual(metrics('a.js', '// temporary: old name. debt-ok: the word is a label\n'), [])
  assert.ok(expiry('expires: 2027-02-31', NOW).fault)
  assert.deepEqual(
    overdue([{ file: 'a.sh', source: '# expires: 2026-12-31\n# expires: 2027-01-01\n' }], NOW),
    ['a.sh:1 expired on 2026-12-31']
  )
})

test('only growth over the whole change counts', () => {
  const debt = 'const x: any = 1\n'
  assert.deepEqual(
    grown(
      [
        { file: 'a.ts', before: debt, after: '' },
        { file: 'b.ts', before: '', after: debt },
      ],
      NOW
    ),
    []
  )
  assert.deepEqual(grown([{ file: 'b.ts', before: debt, after: `${debt}let y: any\n` }], NOW), [
    { metric: 'any', by: 1, where: ['b.ts:2  let y: any'] },
  ])
})

test('a path in a document must exist', () => {
  const tree = new Set(['docs', 'docs/a.md', 'src', 'src/x.ts'])
  const text =
    '[a](a.md) [b](b.md) `src/x.ts:12` `src/y.ts` [w](https://x.y/z.md)\n`src/z.ts` <!-- path-ok: removed -->\n'
  assert.deepEqual(deadPaths('docs/a.md', text, tree), [
    'docs/a.md:1 link to b.md',
    'docs/a.md:1 path src/y.ts',
  ])
})

test('a path into a usual folder that the repository does not have is dead', () => {
  assert.deepEqual(deadPaths('a.md', '`docs/b.md` `other/b.md`', new Set(['a.md'])), [
    'a.md:1 path docs/b.md',
  ])
})

test('a bug is planted in exactly one line', () => {
  assert.equal(plant('if (a) {\n  b()\n}', { old: 'b()', new: 'c()' }), 'if (a) {\n  c()\n}')
  assert.equal(plant('b()\nb()', { old: 'b()', new: 'c()' }), null)
  assert.throws(() => parseCatalog('a\tb\tc\tc\td'), /the same/)
})

test('bare keeps every position', () => {
  const source = "a('x') // y\n/* z\n */ b"
  assert.equal(bare(source).length, source.length)
  assert.equal(bare(source).split('\n').length, 3)
})

test('a test that never ends leaves no process behind', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'checks-'))
  const pidFile = join(dir, 'pid')
  const file = join(dir, 'endless.test.mjs')
  writeFileSync(
    file,
    `import { writeFileSync } from 'node:fs'
writeFileSync(${JSON.stringify(pidFile)}, String(process.pid))
for (;;) {}
`
  )
  const context = process.env.NODE_TEST_CONTEXT
  // With this variable set, a nested `node --test` runs no file.
  delete process.env.NODE_TEST_CONTEXT
  let pid = 0
  const alive = () => {
    try {
      return process.kill(pid, 0)
    } catch {
      return false
    }
  }
  try {
    const root = fileURLToPath(new URL('../../', import.meta.url))
    assert.equal(runTest(relative(root, file), { timeout: 5000 }), false)
    pid = Number(readFileSync(pidFile, 'utf8'))
    for (let i = 0; i < 20 && alive(); i++) await sleep(100)
    assert.equal(alive(), false, `process ${pid} still runs`)
  } finally {
    if (context !== undefined) process.env.NODE_TEST_CONTEXT = context
    if (pid > 0 && alive()) process.kill(pid, 'SIGKILL')
    rmSync(dir, { recursive: true, force: true })
  }
})
