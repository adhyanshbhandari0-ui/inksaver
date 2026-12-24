# InkSaver

Personal, browser-based print preparation for PDFs, presentations and images. Serve this directory over HTTPS or localhost with a static web server. The site uses a service worker for cross-origin isolation and decompresses LibreOffice WebAssembly locally. Allow a first-load reload. No application server, API keys or build step are required.

Documents are processed on your device. The optional encrypted library uses IndexedDB, a local email identifier and a unique passphrase. This is not a verified online identity. Each browser profile has a separate library. Closing the tab locks it. Clearing browser data, losing the passphrase or storage eviction can permanently erase access. Download important files. Trash is cleaned when the library is opened after 30 days. There is no cloud sync or Google sign-in in this build.

PowerPoint requires a modern browser supporting service workers, WebAssembly threads and shared memory. Its initial engine download is about 74 MiB. Large files may exceed available memory, particularly on phones. Check previews for missing fonts and color changes. Standard editable PDF text and backgrounds are processed in page content streams. Scans, grayscale, Eco Color and unsupported page structures can require rendering to pixels. Text on those pages is no longer selectable. Deselect pages to keep original PDF colors and content.

**Remove watermarks** is off by default. Choose pages under Apply to and enable the checkbox below the preview or in Customize colors. Choose Original colors to limit edits to watermark removal. Check the comparison before exporting. Undo or turn off removal to restore the original marks.

The detector checks the whole page, including the center. On editable PDFs it looks for tagged watermark layers, annotations, isolated stamp text and repeated translucent images. On scans it looks for faint diagonal or repeated marks on plain backgrounds and recognizes round or hanging PW corner badges. Scanned marks can resemble real artwork. The detector can miss marks, leave traces over diagrams or affect similar shades. It cannot reconstruct details hidden under opaque pixels. This feature is for print cleanup and does not securely redact PDF data.

## Distributed dependencies and source

- [LibreOffice converter 2.7.2](https://github.com/matbeedotcom/libreoffice-document-converter) under [MPL 2.0](https://mozilla.org/MPL/2.0/), including LibreOffice compiled to WebAssembly. Unmodified npm package @matbee/libreoffice-converter 2.7.2 browser runtime. The .bin files are gzip-compressed soffice.wasm and soffice.data. [LibreOffice source and notices](https://www.libreoffice.org/about-us/licenses/).
- [Mozilla PDF.js 6.5.438](https://github.com/mozilla/pdf.js) under Apache 2.0, including fonts, maps and image decoders. See pdf/LICENSE and asset licenses.
- [pdf-lib 1.17.1](https://github.com/Hopding/pdf-lib), [fflate 0.8.4](https://github.com/101arrowz/fflate), [UTIF 3.1.0](https://github.com/photopea/UTIF.js), pako 1.0.11, and Lucide icons. See licenses and static/lucide-license.txt.
- [heic-to 1.6.7](https://github.com/hoppergee/heic-to) under [LGPL 3.0](https://www.gnu.org/licenses/lgpl-3.0.html). The separately loaded heic.js is the unmodified dist/heic-to.min.js module, replaceable with a compatible build. [Package and source](https://www.npmjs.com/package/heic-to/v/1.6.7).
