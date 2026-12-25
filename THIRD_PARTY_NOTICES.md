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

## llama.cpp v1.2.0 + ggml (local LLM engine, native)

The on-device local-model engine is llama.cpp v1.2.0
(commit 7b923e60af99) with ggml, statically linked into
`liblocal_llm.so` by `scripts/build-local-llm-native.sh`
(pinned tarball, CPU-only arm64). MIT License,
Copyright (c) 2023-2026 The ggml authors;
see https://github.com/ggml-org/llama.cpp/blob/master/LICENSE

KleidiAI v1.32.0 CPU kernels (Arm) are linked in via ggml's
`GGML_CPU_KLEIDIAI` option. Apache License 2.0;
see https://github.com/ARM-software/kleidiai

Model weights are not bundled in the APK; they download on
demand from ggml-org Hugging Face repos (sha256 pinned in
`src/modules/local-llm.js`): Qwen3-1.7B (Apache-2.0) and
Gemma 3 1B QAT (Gemma Terms of Use — weights remain subject
to those terms; the app only downloads them at user request).

## sherpa-onnx / Kokoro v1.1-zh (voice)

On-device speech recognition/synthesis uses sherpa-onnx
(Apache-2.0, https://github.com/k2-fsa/sherpa-onnx) with
ONNX Runtime (MIT). The Kokoro v1.1-zh int8 TTS model
(Apache-2.0, package LICENSE in the model archive) is not
bundled in the APK; it is downloaded on demand from the
sherpa-onnx release at the user's request. The espeak-ng-data
and jieba dict directories in the model archive are not
extracted or used.

## muse-talk (mechanism reference only)

The per-sentence emotion segments and time-of-day scene
mechanisms in `src/modules/expression.js` were learned from
nyosegawa/muse-talk (Apache License 2.0,
https://github.com/nyosegawa/muse-talk) after a static
security review on 2026-12-23. No code, artwork, voice
models, or the muse-talk-body `body.data` package were
copied; the implementation was rewritten for this app.

## three.js (3D avatar engine)

The 3D touch-interaction engine uses three.js 0.180.0
(MIT, https://github.com/mrdoob/three.js), vendored locally in
`assets/vendor/` (license text alongside) and lazy-loaded only
when the 3D interaction page opens. No CDN. The character asset
itself is parametric geometry generated by this app's own code
(`src/modules/avatar3d-model.js`); no third-party character
model, texture, or animation data is bundled.
