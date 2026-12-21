// 门面（集成收口）：M6 BYOK 在 modules/llm.js、M5 抽取在 modules/extraction.js。
// 前端冻结签名：llm{cfg,configured,save,clear} / chatStream(messages,onDelta[,opts])
// / extractByLLM(user,assistant)。configureExtraction 的注入组装在 memory.js
// 门面统一完成（chat/isSecretLike/existingTexts 三件套），此处只转出。
export {
  llm, chatStream, chatComplete, chatWithTools, isMemoryWritePaused,
  MODEL_PRESETS, DEFAULT_PRESET_ID,
  PROVIDERS, DEFAULT_PROVIDER_ID, DiscoveryError,
} from './modules/llm.js';
export { extractByLLM, extractDetailed, extractionState } from './modules/extraction.js';
