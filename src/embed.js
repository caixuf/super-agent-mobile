// 门面（集成收口）：M2 embedding 实现在 modules/embedding.js，此处保持前端
// 冻结签名 embedLocal/embedState/warmupEmbed（docs/frontend-components-contract.md §4）。
export {
  embedLocal, embedState, warmupEmbed, embedBatch, hashEmbed,
  quantizeVec, dequantizeVec,
} from './modules/embedding.js';
