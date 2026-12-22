#!/usr/bin/env bash
# build-local-llm-native.sh — 钉版构建 liblocal_llm.so（llama.cpp JNI shim）
#
# 路线（docs/local-llm.md）：预编译 .so 放
# android/app/src/main/jniLibs/arm64-v8a/（不进 git），日常
# gradle assembleDebug 只打包、不依赖 NDK；与 sherpa-onnx AAR
# 先例同路。本脚本负责预取+校验+构建，全部钉版：
#   NDK r27c            sha256 59c2f6dc…（dl.google.com 官方包）
#   llama.cpp v1.2.0    commit 7b923e60af99，tarball sha256 37b7738a…
#   KleidiAI v1.32.0    llama.cpp cmake 内钉 md5 05f19534…，
#                       本脚本预取后 FETCHCONTENT_SOURCE_DIR 注入
#                       （cmake 不直连网络，离线可复现）
# 工具链落 ~/workspace/toolchain（与 JDK/SDK 同规矩，不装系统目录），
# 下载缓存 toolchain/downloads，源码/构建在 toolchain/local-llm-native。
# 环境覆盖：TOOLCHAIN_DIR / NDK_DIR / JOBS。
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
TOOLCHAIN="${TOOLCHAIN_DIR:-$HOME/workspace/toolchain}"
DL="$TOOLCHAIN/downloads"
WORK="$TOOLCHAIN/local-llm-native"
NDK_DIR="${NDK_DIR:-$TOOLCHAIN/android-ndk-r27c}"
JOBS="${JOBS:-$(nproc 2>/dev/null || echo 4)}"

NDK_ZIP="android-ndk-r27c-linux.zip"
NDK_URL="https://dl.google.com/android/repository/$NDK_ZIP"
NDK_SHA256="59c2f6dc96743b5daf5d1626684640b20a6bd2b1d85b13156b90333741bad5cc"

LLAMA_TGZ="llama.cpp-v1.2.0.tar.gz"
LLAMA_URL="https://codeload.github.com/ggml-org/llama.cpp/tar.gz/refs/tags/v1.2.0"
LLAMA_SHA256="37b7738ab4410424bc0534720c39b9cfd0157f2ee99f971b2428f512c386f895"
LLAMA_DIR="$WORK/llama.cpp-1.2.0"

KLEIDI_TGZ="kleidiai-v1.32.0-src.tar.gz"
KLEIDI_URL="https://github.com/ARM-software/kleidiai/releases/download/v1.32.0/$KLEIDI_TGZ"
KLEIDI_SHA256="a48d373e7c5d721a0aecbf5ddaf0bdf245bc8064e6b84086f13db0e102b553a6"
KLEIDI_DIR="$WORK/kleidiai-v1.32.0"

fetch() { # file url sha256
  local file="$1" url="$2" sha="$3"
  mkdir -p "$DL"
  if [ -f "$DL/$file" ] && echo "$sha  $DL/$file" | sha256sum -c - >/dev/null 2>&1; then
    echo "[fetch] $file cached, sha256 ok"
    return
  fi
  echo "[fetch] $file <- $url"
  curl -L --fail -o "$DL/$file.part" "$url"
  echo "$sha  $DL/$file.part" | sha256sum -c -
  mv "$DL/$file.part" "$DL/$file"
}

fetch "$NDK_ZIP" "$NDK_URL" "$NDK_SHA256"
fetch "$LLAMA_TGZ" "$LLAMA_URL" "$LLAMA_SHA256"
fetch "$KLEIDI_TGZ" "$KLEIDI_URL" "$KLEIDI_SHA256"

mkdir -p "$WORK"
if [ ! -x "$NDK_DIR/toolchains/llvm/prebuilt/linux-x86_64/bin/clang" ]; then
  echo "[ndk] unzip -> $TOOLCHAIN"
  unzip -q -o "$DL/$NDK_ZIP" -d "$TOOLCHAIN"
fi
if [ ! -f "$LLAMA_DIR/include/llama.h" ]; then
  echo "[llama] extract -> $WORK"
  tar xzf "$DL/$LLAMA_TGZ" -C "$WORK"
fi
if [ ! -d "$KLEIDI_DIR" ]; then
  echo "[kleidiai] extract -> $WORK"
  mkdir -p "$KLEIDI_DIR"
  tar xzf "$DL/$KLEIDI_TGZ" -C "$KLEIDI_DIR" --strip-components=1
fi

BUILD="$WORK/build-arm64"
echo "[cmake] configure (arm64-v8a, android-24, Release)"
cmake -S "$REPO/android/app/src/main/cpp" -B "$BUILD" \
  -G "Unix Makefiles" \
  -DCMAKE_TOOLCHAIN_FILE="$NDK_DIR/build/cmake/android.toolchain.cmake" \
  -DANDROID_ABI=arm64-v8a \
  -DANDROID_PLATFORM=android-24 \
  -DANDROID_STL=c++_static \
  -DCMAKE_BUILD_TYPE=Release \
  -DLLAMA_CPP_DIR="$LLAMA_DIR" \
  -DFETCHCONTENT_SOURCE_DIR_KLEIDIAI="$KLEIDI_DIR" \
  -DCMAKE_C_FLAGS="-O3" \
  -DCMAKE_CXX_FLAGS="-O3"

echo "[cmake] build -j$JOBS"
cmake --build "$BUILD" -j"$JOBS" --target local_llm

OUT_DIR="$REPO/android/app/src/main/jniLibs/arm64-v8a"
mkdir -p "$OUT_DIR"
STRIP="$NDK_DIR/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-strip"
cp "$BUILD/liblocal_llm.so" "$OUT_DIR/liblocal_llm.so"
"$STRIP" --strip-unneeded "$OUT_DIR/liblocal_llm.so"

# OpenMP 运行时：静态 STL 下 ggml 的 -fopenmp 可能 DT_NEEDED
# libomp.so；真需要才拷（NDK 自带），不需要不塞包。
READELF="$NDK_DIR/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-readelf"
if "$READELF" -d "$OUT_DIR/liblocal_llm.so" | grep -q "libomp.so"; then
  OMP_SO="$(find "$NDK_DIR/toolchains/llvm/prebuilt/linux-x86_64" \
    -path "*/lib/linux/aarch64/libomp.so" | head -1)"
  [ -n "$OMP_SO" ] || { echo "libomp.so needed but not found in NDK" >&2; exit 1; }
  cp "$OMP_SO" "$OUT_DIR/libomp.so"
  "$STRIP" --strip-unneeded "$OUT_DIR/libomp.so"
  echo "[omp] libomp.so copied (DT_NEEDED)"
else
  rm -f "$OUT_DIR/libomp.so"
  echo "[omp] no libomp DT_NEEDED, not shipped"
fi

echo "[done] jniLibs/arm64-v8a:"
for f in "$OUT_DIR"/*.so; do
  printf "  %s  %s bytes  sha256 %s\n" "$(basename "$f")" \
    "$(stat -c%s "$f")" "$(sha256sum "$f" | cut -d' ' -f1)"
done
"$READELF" -d "$OUT_DIR/liblocal_llm.so" | grep NEEDED || true
