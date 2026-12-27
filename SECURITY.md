# Security policy

## Report a problem

Please report security problems privately, not in a public issue or pull request:
[report a vulnerability](https://github.com/CryptV1p3r/WickXC/security/advisories/new).
Only the maintainer sees your report.

Tell us:

* what someone could do with the problem,
* the steps that show it, on simulated accounts where you can,
* the commit you tried it on, your operating system and your browser.

Never send real API keys, wallet keys or account data. If a key of yours was exposed, cancel it at the exchange first.

WickXC is a personal project, so there is no bug bounty and no promised response time.

## Supported version

Fixes go into the `main` branch only. Please check that the problem is still there in the newest version of it.

## What matters most

* Orders that are sent, changed or copied without the user's consent.
* Access to keys, tokens or the data of another user of the order server (`services/oms-engine`).
* Code of a strategy, an indicator or a marketplace module that gets out of its sandbox.
* A certificate, a signal ledger or a track record that passes its check although it was changed.

A problem in a package that WickXC uses is best reported to that package's own project. Tell us as well if WickXC makes it worse.
