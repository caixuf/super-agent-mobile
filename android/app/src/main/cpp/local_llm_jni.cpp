// local_llm_jni — llama.cpp JNI shim（小桃端侧小模型，docs/local-llm.md）
//
// 单例 model+context（手机内存只容一份），Java 层单线程 executor
// 串行化 load/unload/generate，本文件再加 mutex 兜底。
// 契约（LocalLlmPlugin 调用）：
//   nativeLoad(path, contextTokens, threads) -> null 成功 / 错误文案
//   nativeUnload()
//   nativeGenerate(roles[], contents[], maxTokens, temperature, topP,
//                  repeatPenalty, callback) -> String[]
//        {finishReason, promptTokens, genTokens, prefillMs,
//         firstTokenMs, decodeMs}；失败抛 IllegalStateException
//        callback.onToken(byte[]) 逐段回调 UTF-8 字节（已剥
//        think、字符完整；不用 NewStringUTF，它吃 modified
//        UTF-8，emoji 四字节序列会坏），全文由 Java 侧累积
//   nativeStop() 置原子标志，生成循环在下一个 token 前退出
//   nativeLoaded() -> bool
//
// Qwen3 关思考双保险：chat template 含 <think> 时在 prompt 末尾
// 预填空 think 块（等价 enable_thinking=false），模型直接续答；
// 流式过滤再剥一遍开头的 <think>...</think>（防预填失效泄漏）。
// UTF-8 跨 token 断字在 shim 层攒完整字符再回调，JS 拿到的是
// 可直接渲染的增量。

#include <jni.h>
#include <android/log.h>

#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <mutex>
#include <random>
#include <string>
#include <vector>

#include "llama.h"

#define LOG_TAG "LocalLlm"
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)

namespace {

std::mutex g_mu;
llama_model * g_model = nullptr;
llama_context * g_ctx = nullptr;
std::atomic<bool> g_stop{false};
bool g_backend_ready = false;

using Clock = std::chrono::steady_clock;
int64_t ms_since(Clock::time_point t0) {
    return std::chrono::duration_cast<std::chrono::milliseconds>(
               Clock::now() - t0)
        .count();
}

void log_callback(ggml_log_level level, const char * text, void *) {
    if (level >= GGML_LOG_LEVEL_WARN && text) {
        __android_log_print(ANDROID_LOG_WARN, LOG_TAG, "%s", text);
    }
}

std::string jstring_to_utf8(JNIEnv * env, jstring s) {
    if (!s) return "";
    const char * chars = env->GetStringUTFChars(s, nullptr);
    if (!chars) return "";
    std::string out(chars);
    env->ReleaseStringUTFChars(s, chars);
    return out;
}

// 完整 UTF-8 前缀长度：尾部不完整序列留到下一段。
size_t utf8_complete_prefix(const std::string & s) {
    size_t i = 0;
    while (i < s.size()) {
        unsigned char c = static_cast<unsigned char>(s[i]);
        size_t len = (c < 0x80) ? 1 : (c >> 5) == 0x6 ? 2
                     : (c >> 4) == 0xE ? 3
                     : (c >> 3) == 0x1E ? 4 : 1;
        if (i + len > s.size()) break;
        i += len;
    }
    return i;
}

// 开头 think 块流式过滤：状态机吃字节流，只放行正文。
// - 还没判定：攒够能判断是否以 <think> 开头（容忍前导空白）
// - think 中：吞到 </think> 为止，其后前导空白一并吞
// - 正文：直通（正文中间出现的 <think> 不动，那是模型在说话）
struct ThinkFilter {
    enum State { kUndecided, kInThink, kBody } state = kUndecided;
    std::string hold;

    // 返回可放行的正文字节（可能为空）。
    std::string feed(const std::string & chunk) {
        hold += chunk;
        std::string out;
        bool progress = true;
        while (progress) {
            progress = false;
            if (state == kUndecided) {
                size_t p = hold.find_first_not_of(" \t\r\n");
                if (p == std::string::npos) {
                    // 全是空白：先攒着（可能是 think 前的空白，
                    // 也可能是正文前导空白，判定后再决定去留）
                    if (hold.size() > 64) {  // 太长不像标签前导
                        state = kBody;
                        out += hold;
                        hold.clear();
                    }
                    break;
                }
                static const char * kOpen = "<think>";
                size_t avail = hold.size() - p;
                size_t cmp = std::min(avail, strlen(kOpen));
                if (hold.compare(p, cmp, kOpen, cmp) != 0) {
                    state = kBody;  // 不是 think 开头，正文直通
                    out += hold;
                    hold.clear();
                    break;
                }
                if (avail < strlen(kOpen)) break;  // 攒够再判定
                state = kInThink;
                hold.erase(0, p + strlen(kOpen));
                progress = true;
            } else if (state == kInThink) {
                static const char * kClose = "</think>";
                size_t p = hold.find(kClose);
                if (p == std::string::npos) {
                    // 保留尾部可能的半个闭合标签，其余吞掉
                    size_t keep = std::min(hold.size(), strlen(kClose) - 1);
                    hold.erase(0, hold.size() - keep);
                    break;
                }
                hold.erase(0, p + strlen(kClose));
                // think 后的前导空白吞掉，正文从第一个实字开始
                size_t q = hold.find_first_not_of(" \t\r\n");
                if (q == std::string::npos) {
                    hold.clear();
                    state = kBody;
                    break;
                }
                hold.erase(0, q);
                state = kBody;
                progress = true;
            } else {  // kBody
                out += hold;
                hold.clear();
            }
        }
        return out;
    }

    // 生成结束时吐出残余（未判定完的按正文处理，不吞字；
    // think 中未闭合的残余是思考内容，吞掉不泄漏）。
    std::string flush() {
        if (state == kInThink) {
            hold.clear();
            return "";
        }
        std::string out = hold;
        hold.clear();
        state = kBody;
        return out;
    }
};

void free_locked() {
    if (g_ctx) {
        llama_free(g_ctx);
        g_ctx = nullptr;
    }
    if (g_model) {
        llama_model_free(g_model);
        g_model = nullptr;
    }
}

}  // namespace

extern "C" {

// 返回 null=成功，否则错误文案（Java 层转 load-failed 人话）。
JNIEXPORT jstring JNICALL
Java_top_caixuf_superagent_LocalLlmPlugin_nativeLoad(
        JNIEnv * env, jobject, jstring jpath, jint context_tokens,
        jint threads) {
    std::lock_guard<std::mutex> lock(g_mu);
    std::string path = jstring_to_utf8(env, jpath);
    if (path.empty()) return env->NewStringUTF("empty model path");
    if (!g_backend_ready) {
        llama_log_set(log_callback, nullptr);
        llama_backend_init();
        g_backend_ready = true;
    }
    free_locked();  // 同刻只驻留一个模型，加载新模型自动卸旧
    g_stop.store(false);

    llama_model_params mparams = llama_model_default_params();
    mparams.n_gpu_layers = 0;  // CPU-only 首版（docs/local-llm.md）
    g_model = llama_model_load_from_file(path.c_str(), mparams);
    if (!g_model) {
        return env->NewStringUTF(
            "llama_model_load_from_file failed (corrupt or unsupported GGUF)");
    }
    llama_context_params cparams = llama_context_default_params();
    cparams.n_ctx = context_tokens > 0 ? (uint32_t) context_tokens : 4096;
    cparams.n_batch = 512;
    cparams.n_ubatch = 512;
    cparams.n_threads = threads > 0 ? threads : 4;
    cparams.n_threads_batch = threads > 0 ? threads + 2 : 6;
    cparams.no_perf = true;
    g_ctx = llama_init_from_model(g_model, cparams);
    if (!g_ctx) {
        free_locked();
        return env->NewStringUTF(
            "llama_init_from_model failed (out of memory?)");
    }
    LOGI("loaded %s n_ctx=%u threads=%d", path.c_str(),
         llama_n_ctx(g_ctx), cparams.n_threads);
    return nullptr;
}

JNIEXPORT void JNICALL
Java_top_caixuf_superagent_LocalLlmPlugin_nativeUnload(JNIEnv *, jobject) {
    std::lock_guard<std::mutex> lock(g_mu);
    g_stop.store(true);
    free_locked();
}

JNIEXPORT jboolean JNICALL
Java_top_caixuf_superagent_LocalLlmPlugin_nativeLoaded(JNIEnv *, jobject) {
    std::lock_guard<std::mutex> lock(g_mu);
    return g_model && g_ctx ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT void JNICALL
Java_top_caixuf_superagent_LocalLlmPlugin_nativeStop(JNIEnv *, jobject) {
    g_stop.store(true);
}

// callback: LocalLlmPlugin$TokenCallback { void onToken(String) }
JNIEXPORT jobjectArray JNICALL
Java_top_caixuf_superagent_LocalLlmPlugin_nativeGenerate(
        JNIEnv * env, jobject, jobjectArray jroles, jobjectArray jcontents,
        jint max_tokens, jfloat temperature, jfloat top_p,
        jfloat repeat_penalty, jobject callback) {
    std::lock_guard<std::mutex> lock(g_mu);
    auto fail = [&](const std::string & msg) -> jobjectArray {
        jclass ex = env->FindClass("java/lang/IllegalStateException");
        if (ex) env->ThrowNew(ex, msg.c_str());
        return nullptr;
    };
    if (!g_model || !g_ctx) return fail("model not loaded");
    g_stop.store(false);

    jsize n_msg = env->GetArrayLength(jroles);
    if (n_msg <= 0 || env->GetArrayLength(jcontents) != n_msg) {
        return fail("messages empty or mismatched");
    }
    std::vector<std::string> roles(n_msg), contents(n_msg);
    std::vector<llama_chat_message> chat(n_msg);
    for (jsize i = 0; i < n_msg; i++) {
        roles[i] = jstring_to_utf8(
            env, (jstring) env->GetObjectArrayElement(jroles, i));
        contents[i] = jstring_to_utf8(
            env, (jstring) env->GetObjectArrayElement(jcontents, i));
        chat[i] = {roles[i].c_str(), contents[i].c_str()};
    }

    const char * tmpl = llama_model_chat_template(g_model, nullptr);
    if (!tmpl) return fail("model has no chat template in GGUF metadata");
    std::string tmpl_str(tmpl);
    size_t total_chars = 0;
    for (auto & c : contents) total_chars += c.size();
    std::vector<char> buf(total_chars * 2 + 1024);
    int32_t written = llama_chat_apply_template(
        tmpl, chat.data(), chat.size(), true, buf.data(), (int32_t) buf.size());
    if (written < 0) {
        buf.resize(-written + 16);
        written = llama_chat_apply_template(
            tmpl, chat.data(), chat.size(), true, buf.data(),
            (int32_t) buf.size());
        if (written < 0) return fail("chat template apply failed");
    }
    std::string prompt(buf.data(), written);
    // Qwen3 hybrid thinking 关思考：预填空 think 块，模型直接续答。
    if (tmpl_str.find("<think>") != std::string::npos) {
        prompt += "<think>\n\n</think>\n\n";
    }

    const llama_vocab * vocab = llama_model_get_vocab(g_model);
    std::vector<llama_token> prompt_tokens(prompt.size() + 16);
    int32_t n_prompt = llama_tokenize(
        vocab, prompt.c_str(), (int32_t) prompt.size(),
        prompt_tokens.data(), (int32_t) prompt_tokens.size(),
        true /*add_special: Gemma 需 BOS*/, true /*parse_special*/);
    if (n_prompt < 0) {
        prompt_tokens.resize(-n_prompt);
        n_prompt = llama_tokenize(
            vocab, prompt.c_str(), (int32_t) prompt.size(),
            prompt_tokens.data(), (int32_t) prompt_tokens.size(), true, true);
        if (n_prompt < 0) return fail("tokenize failed");
    }
    prompt_tokens.resize(n_prompt);
    uint32_t n_ctx = llama_n_ctx(g_ctx);
    if ((uint32_t) n_prompt + 32 >= n_ctx) {
        return fail("prompt too long for context (" +
                    std::to_string(n_prompt) + " tokens, ctx " +
                    std::to_string(n_ctx) + ")");
    }

    // 采样链：repeat penalty 治小模型复读，top_k/top_p/temp/dist。
    llama_sampler * smpl = llama_sampler_chain_init(
        llama_sampler_chain_default_params());
    if (repeat_penalty > 1.0f) {
        llama_sampler_chain_add(smpl, llama_sampler_init_penalties(
            llama_vocab_n_tokens(vocab), 64, repeat_penalty, 0.0f, 0.0f));
    }
    llama_sampler_chain_add(smpl, llama_sampler_init_top_k(40));
    llama_sampler_chain_add(smpl, llama_sampler_init_top_p(top_p, 1));
    llama_sampler_chain_add(smpl, llama_sampler_init_temp(temperature));
    std::random_device rd;
    llama_sampler_chain_add(smpl, llama_sampler_init_dist(rd()));

    // 回调方法句柄
    jclass cb_class = callback ? env->GetObjectClass(callback) : nullptr;
    jmethodID on_token = cb_class
        ? env->GetMethodID(cb_class, "onToken", "([B)V")
        : nullptr;

    auto t_start = Clock::now();
    llama_memory_clear(llama_get_memory(g_ctx), true);
    llama_batch_ext * batch = llama_batch_ext_init(g_ctx);
    if (!batch) {
        llama_sampler_free(smpl);
        return fail("llama_batch_ext_init failed");
    }
    auto decode_tokens = [&](const llama_token * tokens, int32_t n,
                             llama_pos pos0) -> bool {
        llama_batch_ext_clear(batch);
        for (int32_t i = 0; i < n; i++) {
            int32_t idx = llama_batch_ext_add_token(batch, 0, tokens[i]);
            if (idx < 0) return false;
            llama_pos p = pos0 + i;
            llama_batch_ext_set_pos(batch, idx, &p);
        }
        llama_batch_ext_set_output_logits(batch, n - 1, true);
        return llama_process(g_ctx, LLAMA_PROCESS_TYPE_DECODE, batch) == 0;
    };
    // prefill 分块 decode
    int32_t pos = 0;
    while (pos < n_prompt) {
        if (g_stop.load()) {
            llama_batch_ext_free(batch);
            llama_sampler_free(smpl);
            return fail("stopped during prefill");
        }
        int32_t chunk = std::min<int32_t>(512, n_prompt - pos);
        if (!decode_tokens(prompt_tokens.data() + pos, chunk, pos)) {
            llama_batch_ext_free(batch);
            llama_sampler_free(smpl);
            return fail("llama_process failed during prefill");
        }
        pos += chunk;
    }
    int64_t prefill_ms = ms_since(t_start);
    int64_t first_token_ms = -1;

    ThinkFilter filter;
    std::string pending;   // UTF-8 未完整尾巴
    std::string full_text;
    std::string finish = "stop";
    int32_t gen_tokens = 0;
    auto emit = [&](const std::string & bytes) {
        if (bytes.empty()) return;
        full_text += bytes;
        if (callback && on_token) {
            jbyteArray delta = env->NewByteArray((jsize) bytes.size());
            if (delta) {
                env->SetByteArrayRegion(
                    delta, 0, (jsize) bytes.size(),
                    reinterpret_cast<const jbyte *>(bytes.data()));
                env->CallVoidMethod(callback, on_token, delta);
                env->DeleteLocalRef(delta);
                if (env->ExceptionCheck()) env->ExceptionClear();
            }
        }
    };

    int32_t budget = max_tokens > 0 ? max_tokens : 512;
    for (int32_t i = 0; i < budget; i++) {
        if (g_stop.load()) { finish = "stopped"; break; }
        if ((uint32_t) (n_prompt + gen_tokens) + 1 >= n_ctx) {
            finish = "length";
            break;
        }
        llama_token tok = llama_sampler_sample(smpl, g_ctx, -1);
        llama_sampler_accept(smpl, tok);
        if (llama_vocab_is_eog(vocab, tok)) { finish = "stop"; break; }
        gen_tokens++;
        char piece[256];
        int32_t n_piece = llama_token_to_piece(
            vocab, tok, piece, sizeof(piece), 0, false);
        std::string bytes;
        if (n_piece < 0) {
            std::vector<char> big(-n_piece);
            n_piece = llama_token_to_piece(
                vocab, tok, big.data(), (int32_t) big.size(), 0, false);
            if (n_piece > 0) bytes.assign(big.data(), n_piece);
        } else if (n_piece > 0) {
            bytes.assign(piece, n_piece);
        }
        if (first_token_ms < 0 && !bytes.empty()) {
            first_token_ms = ms_since(t_start);
        }
        std::string filtered = filter.feed(bytes);
        pending += filtered;
        size_t complete = utf8_complete_prefix(pending);
        if (complete > 0) {
            emit(pending.substr(0, complete));
            pending.erase(0, complete);
        }
        if (i + 1 == budget) { finish = "length"; break; }
        if (!decode_tokens(&tok, 1, n_prompt + gen_tokens - 1)) {
            llama_batch_ext_free(batch);
            llama_sampler_free(smpl);
            return fail("llama_process failed during generation");
        }
    }
    // 收尾：过滤器残余 + UTF-8 尾巴（不完整序列丢弃不发乱码）
    pending += filter.flush();
    size_t complete = utf8_complete_prefix(pending);
    if (complete > 0) emit(pending.substr(0, complete));
    llama_batch_ext_free(batch);
    int64_t total_ms = ms_since(t_start);
    int64_t decode_ms = first_token_ms >= 0 ? total_ms - first_token_ms : 0;
    llama_sampler_free(smpl);

    (void) full_text;  // 全文 Java 侧由 delta 累积，不经 JNI 字符串
    std::string vals[6] = {finish, std::to_string(n_prompt),
                           std::to_string(gen_tokens),
                           std::to_string(prefill_ms),
                           std::to_string(first_token_ms),
                           std::to_string(decode_ms)};
    jclass str_class = env->FindClass("java/lang/String");
    jobjectArray out = env->NewObjectArray(6, str_class, nullptr);
    for (int i = 0; i < 6; i++) {
        jstring s = env->NewStringUTF(vals[i].c_str());
        env->SetObjectArrayElement(out, i, s);
        env->DeleteLocalRef(s);
    }
    LOGI("generate done finish=%s prompt=%d gen=%d prefill=%lldms ttft=%lldms decode=%lldms",
         finish.c_str(), n_prompt, gen_tokens, (long long) prefill_ms,
         (long long) first_token_ms, (long long) decode_ms);
    return out;
}

}  // extern "C"
