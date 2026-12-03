# Security Policy

This page says how to report a security problem in Margaya, what happens next, and what we promise people who look for problems in good faith.

Every Margaya install serves the short, machine-readable version of this page at `/.well-known/security.txt` ([RFC 9116](https://www.rfc-editor.org/rfc/rfc9116)), and so does the project website.

## Reporting a vulnerability

Report security problems privately. Do not open a public issue, and do not put details in a pull request or a discussion.

Use [GitHub's private vulnerability reporting](https://github.com/manu14357/Margaya/security/advisories/new). It tells the maintainers directly and keeps the conversation private until a fix is released. You need a GitHub account; the project has no security mailbox.

If you cannot use it, open a [GitHub Discussion](https://github.com/manu14357/Margaya/discussions) or an [issue](https://github.com/manu14357/Margaya/issues) that asks the maintainer for a private contact, with no details of the problem.

If the problem is in one particular Margaya instance, for example a weak setting or a leaked key, and not in Margaya's code, report it to the people who run that instance. Its own `/.well-known/security.txt` says where, if they have set a contact.

## What to include

As far as you have it:

- the version or commit you tested, and how Margaya was installed (Docker image, Helm chart, desktop app, from source)
- the endpoint, screen, file or flow involved
- the steps to reproduce it, or a proof of concept
- what an attacker gains, and what they need first: no account, a member account, an admin account, an API key
- any settings that differ from the defaults
- whether you want to be named in the advisory, and how

Please write in English. One report per problem is easiest to follow.

## What to expect

Margaya is maintained by a small volunteer team, so these are targets we work to, not a paid service level:

| Step | Target |
| ---- | ------ |
| We confirm we received your report | within 5 days |
| We tell you whether we can reproduce it, and how severe we think it is | within 14 days |
| We send you an update while the fix is in progress | at least every 14 days |
| A fix for a critical or high severity problem is released | within 30 days |
| A fix for other problems is released | within 90 days |

Anything that can be used against a running instance comes before other work. If we will miss a target, we tell you and say why.

You get credit in the advisory, unless you would rather stay anonymous. Margaya has no bug bounty and cannot pay for reports.

## Coordinated disclosure

- Please keep the details private until a fix is released, or until 90 days after your report, whichever comes first. If we need longer, we ask you and explain. If you have a deadline of your own, say so in the report and we work to it.
- When the fix ships, we publish a [GitHub Security Advisory](https://github.com/manu14357/Margaya/security/advisories) with the affected and fixed versions, the severity, and what operators should do, including any credentials worth changing. We ask for a CVE ID where one applies.
- After the advisory is public you are free to publish your own write-up. Telling us the date helps us point operators to it.

## Safe harbour

We want people to look for security problems in Margaya. If you act in good faith and follow this policy:

- We consider your research authorised, and we will not take legal action against you or ask anyone else to.
- If someone else takes action against you for research that followed this policy, we will say publicly that you acted within it.
- We will not ask you to keep a problem secret after it is fixed and published.

Good faith means:

- You test only on an install you own or have clear permission to test. Margaya has no hosted service: run your own copy for testing. Other people's instances belong to their operators, and this policy cannot give permission for them.
- You do not read, change or delete data that is not yours. If you come across some, stop, and tell us without keeping a copy.
- You do not disrupt a service: no denial of service, no spam, no social engineering of maintainers or users, no physical attacks.
- You use a problem only as far as needed to show that it exists.
- You give us a fair chance to fix it before you make it public, as described above.

This promise is made by the Margaya maintainers for Margaya's own code and project resources. It cannot bind anyone else, such as the operator of an instance or a hosting provider. If you are not sure whether something is covered, ask first through the reporting link.

## Scope

In scope:

- the API (`apps/api`), including sign-in, permissions, API keys, webhooks, WebSockets and the built-in MCP and A2A endpoints
- the web app (`apps/web`)
- the desktop app (`apps/desktop`) and its updater
- the MCP package (`packages/mcp`)
- the Helm chart and the published Docker images
- the release pipeline in this repository: a way to change a released image, chart, installer or package

Out of scope:

- findings that need a host or database that is already compromised
- things an instance admin or workspace owner can do with the rights they already have
- denial of service through sheer request volume
- missing hardening headers or best-practice settings with no shown impact
- reports from automated scanners with no proof that the problem can be used
- vulnerabilities in third-party dependencies with no working path through Margaya. For these, a pull request that bumps the dependency is welcome and can be public.
- instances run by other people, and services Margaya connects to but does not make

Self-hosted deployments are configured by their operator. Reports that depend on an insecure configuration are useful when Margaya's own defaults or documentation lead operators there; please say which default you followed.

## Supported versions

Fixes land on the latest release. Self-hosted instances should track the most recent version; older versions do not receive backported patches.

| Version | Supported |
| ------- | --------- |
| Latest release | Yes |
| Older releases | No |

### Support period

A release is supported from the day it ships until the next release replaces it. Security fixes ship as a new release, usually a patch release, so staying supported means upgrading. There is no long-term-support line.

| Component | Supported version | How you get fixes |
| --------- | ----------------- | ----------------- |
| Docker images (`margaya`, `api`, `web`) | The latest release tag | Pull the new tag. `latest` always points at it. |
| Helm chart | The chart version matching the latest release | `helm upgrade` to the new chart version. |
| Desktop app | The latest release | The app updates itself. Linux `.deb` and `.rpm` installs need the new package. |
| MCP package (`@margaya/mcp`) | The latest published version | Update the package. |

Database migrations run at startup and apply every step since your version, so an unsupported install can usually upgrade straight to the latest release. Read the release notes in between for breaking changes, and follow the [upgrade guide](https://manu14357.github.io/Margaya/docs/core/installation/migration).

Security fixes are free of charge for every edition. A commercial agreement may add a longer support period or a patch SLA; when it does, the agreement states it.

## Vulnerability handling

This is how a report becomes a fix, written with the EU Cyber Resilience Act's vulnerability handling duties in mind:

1. **Receive.** Reports come in privately, as described above.
2. **Assess.** We confirm the issue, score its severity with CVSS and decide which releases are affected.
3. **Fix.** We fix it on the latest release line and test the fix. Vulnerabilities that are actively exploited, or that expose data or credentials on a running instance, come before all other work.
4. **Release.** We ship the fix in a new release, with signed images, build provenance and SBOMs.
5. **Disclose.** We publish a GitHub Security Advisory with a CVE ID where one applies, the affected and fixed versions, the severity, and what operators should do. We credit the reporter unless they ask otherwise.

Where Margaya is placed on the EU market as a product with digital elements, we report actively exploited vulnerabilities and severe incidents through ENISA's Single Reporting Platform within the Cyber Resilience Act's deadlines: an early warning within 24 hours of becoming aware, a notification within 72 hours, and a final report within 14 days of a fix being available (within one month for a severe incident). We also tell affected users directly through the advisory.

We track vulnerabilities in third-party components too. Each release lists its dependencies in a published SBOM, and dependency updates are automated. A vulnerable dependency that Margaya actually reaches is handled like a vulnerability in Margaya's own code.

## Verifying releases

Every release publishes:

- Docker images signed with keyless [Sigstore cosign](https://docs.sigstore.dev/), with SLSA build provenance and SPDX SBOMs attached in the registry.
- A Helm chart signed the same way, with build provenance.
- Desktop installers with a `SHA256SUMS.txt` file and build provenance.
- SBOMs (CycloneDX and SPDX) for the source dependencies and for each image, attached to the GitHub Release with their own checksum file.

The [verify a release](https://manu14357.github.io/Margaya/docs/core/installation/verify-a-release) guide shows how to check each of these.

## API key format

Every API key has the same shape, so that a leaked key can be recognised by people and by secret scanners:

```text
mgy_ + 64 random characters + 6 checksum characters
```

- 74 characters in all. Every character after the `mgy_` prefix is one of `0-9`, `A-Z`, `a-z`.
- Pattern for scanners: `\bmgy_[0-9A-Za-z]{70}\b`
- The last six characters are a checksum of the 64 random ones: their CRC-32 (the one zlib and PNG use), written as a base-62 number with the digits `0-9`, `A-Z`, `a-z` in that order, and padded on the left with `0` to six characters. A scanner can check it offline, so a random string that only looks like a key is not reported.

Keys created before this format are 64 letters with no prefix; they keep working and cannot be recognised this way. The [API authentication guide](https://manu14357.github.io/Margaya/docs/api-reference/authentication) describes the format in full.

Margaya is self-hosted, so the project cannot revoke anyone's key. If you find a key in a public place, tell its owner or the operator of the instance it belongs to. The owner revokes it under **Settings** > **Account** > **API keys**.
