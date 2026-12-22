# Third-Party Notices

## @earendil-works/pi-agent-core 1.11.0

The agent tool loop in this app is provided by
`@earendil-works/pi-agent-core` (exact version pinned in
`package.json`), bundled into `dist/modules/pi-agent.<hash>.js`
by esbuild with tree-shaking. Only the loop subset is bundled;
provider implementations are not included — model transport stays
on the app's own BYOK/native-bridge layer via a custom `streamFn`.

pi-agent-core's runtime dependencies `@earendil-works/pi-ai` and
`@earendil-works/pi-schema` (both 1.11.0) are not direct
dependencies of this app; tree-shaking pulls in only the small
pi-ai transcript/validation helpers the loop itself imports.
pi-schema itself is not bundled: the build aliases it to the
app's own lightweight validator (`src/modules/pi-schema-lite.js`),
and the build fails if pi-schema code enters the bundle. The
pi-schema license is reproduced below for completeness since it
remains a transitive dependency in `node_modules`.

### MIT License — pi-agent-core, pi-ai

Copyright (c) Mario Zechner

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

### MIT License — pi-schema

Copyright (c) Earendil Works

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## esbuild 0.28.2 (build tool only, not bundled)

Copyright (c) Evan Wallace

MIT License; see https://github.com/evanw/esbuild/blob/main/LICENSE.md
