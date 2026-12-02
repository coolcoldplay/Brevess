# PDFFigures2 engine

Brevess uses the pinned upstream PDFFigures2 command-line engine only for
PDF workspaces. MinerU remains responsible for text structure; PDFFigures2
provides whole Figure images, Figure identifiers, captions, pages, and PDF
boundaries. Web-publisher Figure extraction does not use this engine.

The generated `pdffigures2.jar` is intentionally excluded from source control.
Builds use the reviewed `scripts/pdffigures2-security.patch` on the pinned upstream source. It selects the JDK logging backend for SLF4J, updates Bouncy Castle, and removes publishing-only plugins. Use a JDK 8 to rebuild the reference archive. The SHA-256 of the final engine is pinned in `VERSION.json`.

Build and verify it with `scripts/build-pdffigures2.ps1`. Release packages must
include this directory's `VERSION.json` and `LICENSE.txt` alongside the JAR.
