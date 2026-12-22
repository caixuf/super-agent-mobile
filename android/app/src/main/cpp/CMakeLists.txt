# local_llm JNI shim 构建（预编译 .so 路线，docs/local-llm.md）。
# 日常 gradle assembleDebug 不走这里：scripts/build-local-llm-native.sh
# 用 NDK 工具链编出 liblocal_llm.so 放 jniLibs/arm64-v8a/（不进 git，
# 与 sherpa-onnx AAR 先例同路），gradle 只打包。
# LLAMA_CPP_DIR 指向钉版 llama.cpp 源码树（脚本负责预取+校验）。
cmake_minimum_required(VERSION 3.22)
project(local_llm CXX)

if(NOT DEFINED LLAMA_CPP_DIR)
    message(FATAL_ERROR "LLAMA_CPP_DIR not set (llama.cpp pinned source tree)")
endif()

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

# llama.cpp / ggml：CPU-only、静态链进 shim 单 .so、不带
# common/mtmd/tools（chat template 用 llama 核心 legacy 实现）。
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_COMMON OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TOOLS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_APP OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_MTMD OFF CACHE BOOL "" FORCE)
set(LLAMA_OPENSSL OFF CACHE BOOL "" FORCE)
set(GGML_NATIVE OFF CACHE BOOL "" FORCE)
set(GGML_BACKEND_DL OFF CACHE BOOL "" FORCE)
set(GGML_LLAMAFILE OFF CACHE BOOL "" FORCE)
# 单变体 armv8.2-a+dotprod+fp16 保底（2017+ 旗舰/中端覆盖），
# KleidiAI kernel 运行时按 CPU 特性分发吃 i8mm/SVE 收益；
# 不做 ALL_VARIANTS 多 .so dlopen（打包/落盘复杂度，见 docs）。
set(GGML_CPU_ARM_ARCH "armv8.2-a+dotprod+fp16" CACHE STRING "" FORCE)
set(GGML_SYSTEM_ARCH "ARM" CACHE STRING "" FORCE)
set(GGML_CPU_KLEIDIAI ON CACHE BOOL "" FORCE)
set(GGML_OPENMP ON CACHE BOOL "" FORCE)

add_subdirectory(${LLAMA_CPP_DIR} build-llama EXCLUDE_FROM_ALL)

add_library(local_llm SHARED local_llm_jni.cpp)
target_include_directories(local_llm PRIVATE
    ${LLAMA_CPP_DIR}/include
    ${LLAMA_CPP_DIR}/ggml/include)
target_link_libraries(local_llm PRIVATE llama ggml log)
target_compile_options(local_llm PRIVATE -O3 -fvisibility=hidden)
# 16KB 页对齐（Android 15+ 设备要求，NDK r27 默认已处理，
# 显式写死防工具链漂移）
target_link_options(local_llm PRIVATE
    -Wl,-z,max-page-size=16384
    -Wl,--exclude-libs,ALL)
