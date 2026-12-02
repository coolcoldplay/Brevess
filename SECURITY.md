# Security policy

Please do not report credential exposure or exploitable security issues in a
public GitHub issue. Send a minimal report to `brevess0729@163.com` and exclude
real API keys, private papers, full browser profiles, and unnecessary personal
data. Synthetic reproduction files are preferred.

API keys are intended to remain in browser extension storage. Migration
exports can contain credentials and must be handled like password files.

## Reviewing a public release

Treat extension identifiers, message names, page markup and earlier releases as public. Review privileged operations using the browser-supplied sender, tab and document identity. A model response, publisher DOI or page event alone cannot grant permission to read a different document, send research data or change saved work.

For research involving confidential material, enable the external-service block or add the research site and `file:` in Settings before starting cloud tools. An explicitly allowed cloud operation sends material to the configured recipient. Provider retention depends on the account and service agreement. Keep local-only processing available for manual reading.

Before publishing, inspect the source tree and its reachable Git history for credentials and private sample data. Locally scan the assembled package independently. Review each match by its purpose, including public browser identity keys and documentation fixtures. Rotate any confirmed credential through its issuer. Check the versions actually embedded in the renderer and demo against public advisories. Compare the release's targeted tests and performance measurements with the previous accepted build.

The optional Windows PDF companion has a separate Java dependency set and update lifecycle. Check the actual runtime classpath and the Windows JRE archive when rebuilding it. The browser ZIP has no native PDF engine. The reviewed companion settings, pinned package hashes and upstream patch are in `extension/native-host/pdffigures2/VERSION.json`, `extension/native-host/runtime-version.json` and `scripts/pdffigures2-security.patch`.

