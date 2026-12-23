# Security Policy

## Supported versions

Security fixes go into the latest version on the `main` branch.

| Version | Supported |
|---|---|
| 0.1.x | Yes |

## Report a vulnerability

Please do not open a public issue.

- Preferred: [report it privately on GitHub](https://github.com/Navo24S/open-freight-co2/security/advisories/new).
- Or write to [support@navo24.com](mailto:support@navo24.com) with "open-freight-co2 security" in the subject.

Tell us which version or commit you used, how to reproduce the problem and what an attacker could do with it. We will work with you on a fix and agree on when to publish the details. We will credit you if you want that.

## Scope

This policy covers the code in this repository. The library runs locally, uses only the Python standard library and makes no network requests. Crashes, hangs or excessive resource use caused by untrusted input are in scope.

A wrong emission result is not a security problem. Please open an [issue](https://github.com/Navo24S/open-freight-co2/issues/new/choose) for it.

For a problem in the hosted Navo services, including [carbon.navo24.com](https://carbon.navo24.com), write to the same email address.
