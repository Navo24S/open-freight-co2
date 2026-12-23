# Changelog

Notable changes to this project are listed here. The format is based on [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Website with an AI assistant in `site/`: the calculator in JavaScript, checked against the Python engine on 18,000 random shipments, and two read-only actions other agentic websites can call.
- Contributing guide, code of conduct, security policy, changelog, and issue and pull request templates.

## [0.1.0] - 2026-12-23

First public version.

### Added

- CO2e calculation for 12 shipping types across sea, air, road and rail, following ISO 14083:2023 and the GLEC Framework v3.2.
- Well-to-wheel, tank-to-wheel and well-to-tank results for each leg and in total.
- Shipments with several legs, and `intensity_override` for a carrier's own intensities.
- Emission factors in one JSON file, each with its source. Assumed factors are marked in the result.
- Python API (`calculate`) and command line (`python -m open_freight_co2`).
- Methodology, worked examples and tests on Python 3.10 and 3.14.

[Unreleased]: https://github.com/Navo24S/open-freight-co2/compare/1c1f470...main
[0.1.0]: https://github.com/Navo24S/open-freight-co2/tree/1c1f470
