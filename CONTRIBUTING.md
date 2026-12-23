# Contributing to Open Freight CO2

Bug reports, factor corrections, documentation fixes and code are all welcome. By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Report a problem or suggest a change

Open an [issue](https://github.com/Navo24S/open-freight-co2/issues/new/choose) and pick the form that fits:

- **Bug report**: the calculator crashes or returns a number that does not match the documented formula.
- **Factor or method correction**: an emission factor, a source citation or a rule is wrong or out of date.
- **Feature request**: something new, such as a transport unit or a region.

Do not report security problems in a public issue. See [SECURITY.md](SECURITY.md).

Remove customer names, booking references and other private data from any example you post.

## Set up

You need Python 3.10 or newer. There is nothing to install.

```sh
git clone https://github.com/Navo24S/open-freight-co2
cd open-freight-co2
python -m unittest discover -s tests -t .
```

## Rules for changes

- **Standard library only.** No third-party dependencies, network calls, API keys or telemetry.
- **Every factor has a source.** Entries in `open_freight_co2/data/factors.json` cite the table or section they come from in `src`. If a value is our assumption and not a published figure, set `assumption` to `true` and explain it in [docs/METHODOLOGY.md](docs/METHODOLOGY.md).
- **Every change in results has a test.** Use an example that can be checked by hand, as in `tests/test_engine.py`. State the old and new numbers in the pull request.
- **Documentation moves with the code.** Update README.md or docs/METHODOLOGY.md when behaviour changes.
- **Users see it in the changelog.** Add a line under `Unreleased` in [CHANGELOG.md](CHANGELOG.md).
- **Only submit what you may share.** Do not copy factors from databases whose terms do not allow it.

For a new shipping type or a change of method, open an issue first so we can agree on the approach before you write code.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Make one focused change.
3. Run the tests.
4. Open a pull request against `main` and fill in the template.

GitHub Actions runs the tests on Python 3.10 and 3.14. They must pass before a merge. A maintainer reviews the change and may ask for edits.

## License

Contributions are accepted under the [Apache License 2.0](LICENSE), as described in section 5 of the license. There is no separate contributor agreement.
