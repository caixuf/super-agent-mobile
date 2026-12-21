// 门面（集成收口）：M7 sync + M9 connect 组装。
// 前端冻结签名：sync{cfg,configured,save,clear} / fetchHostTasks() / fetchHostRecall(q)。
// 注入（任务清单）：sync ← M1 storage（配置/队列落盘）+ M8 secureStore（token/队列
// 加密区）+ M9 connection（连接状态/鉴权头归 M9，sync 只管增量队列与合并）。
// 主机记忆同步端点 POST /api/memories/sync 为提案契约、主机未实现，flush 404
// 留队明说不假成功（见 modules/sync.js 头注）；已核实端点 tasks/recall 真可用。
import { storage } from './modules/storage.js';
import { secureStore, validateEndpoint, isSecretLike } from './modules/security.js';
import { connect } from './modules/connect.js';
import {
  sync, syncState, configureSync, fetchHostTasks, fetchHostRecall,
  enqueueOp, enqueueOps, flushSync, syncNow, mergeRemote,
} from './modules/sync.js';

configureSync({
  storage,
  secureStore,
  connection: connect,
  validateEndpoint,
  isSecretLike,
});

export {
  sync, syncState, fetchHostTasks, fetchHostRecall,
  enqueueOp, enqueueOps, flushSync, syncNow, mergeRemote, connect,
};
