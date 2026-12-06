# Security policy

## Supported versions

Security fixes land on `main`, which also deploys the
[browser demo](https://brendanh18.github.io/OpenStreetDrive/). The newest release gets them in its
next release; older releases are not patched.

| Version | Supported |
|---|---|
| `main` and the browser demo | Yes |
| Newest release (see [CHANGELOG.md](CHANGELOG.md)) | Yes, through the next release |
| Older releases | No |

## Report a vulnerability

Please report a vulnerability privately, not in a public issue, pull request or discussion:
open a [private vulnerability report](https://github.com/BrendanH18/OpenStreetDrive/security/advisories/new)
on this repository (the **Security** tab, then **Report a vulnerability**). Only the maintainers
see it.

Include what you can of:

- the component (the local server, the browser app, the static demo, the map pipeline or a script)
  and the commit or demo URL you tested;
- the steps or a proof of concept that shows the problem, and what an attacker gains;
- whether you have told anyone else.

You should get an acknowledgement within a week. Once the problem is confirmed, the fix is made
in a private fork when it needs one and released with a GitHub security advisory that credits you,
unless you would rather not be named. Please give us a reasonable time to fix it before you
disclose it publicly.

## What is in scope

The local server (`server.py`, `jev/`) holds paid provider keys and is meant to be reachable only
from pages it served itself on this machine. Its defences are described in `jev/security.py` and
the [server API reference](docs/reference/server-api.md). Reports we especially want:

- a way for another website, or a rebinding DNS name, to make requests to the local server, read
  its responses or spend its keys;
- a stored provider key, or the `.env` file, reaching the browser, a saved run, a recording, a log
  or the static demo;
- script injection through a map pack, a saved run, a recording, an imported evaluation or a
  shared link, in the app or the static demo;
- path traversal or arbitrary file writes through the server's API or the repository's scripts;
- a weakness in the GitHub Actions workflows, such as untrusted input reaching a shell or a token
  with more permission than its job needs.

## What is not

- Running the server on a non-loopback address, or exposing it through a tunnel or proxy; the
  server refuses such hosts by design, and working around that is unsupported.
- Driving faults, wrong verdicts and map errors. These are bugs, not vulnerabilities: report them
  with the [issue templates](.github/ISSUE_TEMPLATE/).
- Costs from model calls you started yourself, and the rate limits of model providers.
- Vulnerabilities in a dependency that do not affect this project; Dependabot keeps them up to
  date.
