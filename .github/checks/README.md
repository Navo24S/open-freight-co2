# Checks that check the checks

A green test proves nothing until it has been seen to fail. These checks ask what a normal pull request does not ask.

| Command | When | What it refuses or reports |
| --- | --- | --- |
| `node .github/checks/checks.mjs change` | every pull request | growth of untyped code, temporary code with no date, a dead path in a document, agent rules over 16 KB |
| `node .github/checks/checks.mjs bugs` | on schedule | a bug planted on purpose that no test catches |
| `node .github/checks/checks.mjs random` | on schedule, with a new seed | a rule that fails on random input |
| `node .github/checks/checks.mjs dates` | on schedule | temporary code whose date passed |

The workflow is `.github/workflows/check-the-checks.yml`. The scheduled run blocks nothing. A red run opens one issue with
the label `checks-red`. A pull request that changes `.github/checks/` runs everything.

## How to pass `change`

- `any` in TypeScript: state the type, or use `unknown` and narrow it.
- A database read: `const rows = (data ?? []) as Row[]`.
- Python: `def f(ref: str) -> str | None:`.
- Temporary code: `// temporary: read both columns. expires: 2027-01-20`. The date is at most 30 days ahead.
- The debt is right as it is: `debt-ok: <why>` in a comment on the line or the line above.
- A document names a file that is gone on purpose: `<!-- path-ok: why -->` on the line.

Old debt can stay. Moving code between files is free. Only growth over the whole change is refused.

## How to add a planted bug

1. Add one row to `planted-bugs.tsv`: id, file, the line as it is, the broken line, the test. Use tabs.
2. Run `node .github/checks/checks.mjs bugs <id>`. The word must be `caught`.
3. `survived` means that the test is too weak. Strengthen the test. Do not delete the row.
4. `stale` means that the line changed. Update the row. `red-base` means that the test fails without the bug.

## How to repeat a failure on random input

The failure prints `PROPERTY_SEED` and `PROPERTY_RUNS`. Set both and run `node .github/checks/checks.mjs random`. Add the
input as a normal test. Then fix the code. Then close the issue by hand: another seed can miss the same bug.

## Files

- `checks.mjs` is the same in every repository. Do not change it in one repository only.
- `config.json` is for this repository: the base branch, how tests run, what to install, what to ignore.
