// pi-schema 轻量替代（构建 alias 目标，2026-12-22 三席评审瘦身）：
// pi-ai 的 validateToolArguments 只用 pi-schema 的 compile() +
// formats 两件；完整 pi-schema（compiler/coerce/explain/checks +
// 全套 format 校验器）实测占 pi bundle 55,617B / 83,901B（66%），
// 而本 App 工具 schema 只是注册表生成的扁平子集
// （object/string/integer + required/additionalProperties/
// maxLength/minimum/maximum）。scripts/build.mjs 用 esbuild alias
// 把 @earendil-works/pi-schema 与 .../formats 指到本文件，
// bundle 不再带完整校验器；Node 单测直跑 src 时 pi 仍用真
// pi-schema，本文件由单测直测 + bundle 产物测双覆盖防分叉。
//
// 安全口径不变：本校验只是 pi 循环的第一道形状闸，执行前
// tool-layer.validateToolCall 还会按注册表再验一遍（未知字段/
// 类型/超长/范围），轻校验放宽不构成透传通道。支持子集外的
// 关键字（$ref/format/patternProperties 等）一律 fail-closed
// 报错喂回模型，不静默放行——将来工具 schema 用到新关键字时
// 必须先扩这里并补测，或撤 alias 回完整 pi-schema。
//
// compile(schema, {coerce}) -> { parse(value) }，与 pi-schema
// 同形状：{ok:true, value} | {ok:false, errors:[{path,message}]}
// path 为 JSON Pointer（pi-ai 再转 dotted path 给模型看）。
// coerce 与 pi 口径对齐本 App 用得到的三种：数字字符串转
// number/integer、'true'/'false' 转 boolean、单值包 array、
// 可选属性 null 视为未提供（必填 null 仍报错）。

export const formats = {};

const SUPPORTED = new Set([
  'type', 'properties', 'required', 'additionalProperties', 'items',
  'enum', 'const', 'minimum', 'maximum', 'exclusiveMinimum',
  'exclusiveMaximum', 'minLength', 'maxLength', 'pattern',
  'minItems', 'maxItems', 'minProperties', 'maxProperties',
  'anyOf', 'oneOf', 'allOf', 'description', 'title', 'default',
  'examples', '$schema', '$id',
]);

function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number' && Number.isInteger(v)) return 'integer';
  return typeof v;
}

function coerceValue(schema, value) {
  const t = schema?.type;
  if (typeof value === 'string') {
    if ((t === 'number' || t === 'integer') && value.trim() !== ''
      && Number.isFinite(Number(value))) return Number(value);
    if (t === 'boolean' && (value === 'true' || value === 'false')) {
      return value === 'true';
    }
  }
  if (t === 'array' && !Array.isArray(value) && value !== undefined) {
    return [value];
  }
  return value;
}

function validate(schema, value, path, errors, coerce) {
  if (!schema || typeof schema !== 'object') return value;
  for (const key of Object.keys(schema)) {
    if (!SUPPORTED.has(key)) {
      errors.push({
        path,
        message: `unsupported schema keyword "${key}" (pi-schema-lite fail-closed)`,
      });
      return value;
    }
  }
  if (coerce) value = coerceValue(schema, value);
  if (schema.const !== undefined && value !== schema.const) {
    errors.push({ path, message: `must be ${JSON.stringify(schema.const)}` });
    return value;
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    errors.push({
      path,
      message: `must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}`,
    });
    return value;
  }
  for (const [key, mode] of [['anyOf', 'any'], ['oneOf', 'one'], ['allOf', 'all']]) {
    if (!Array.isArray(schema[key])) continue;
    const results = schema[key].map((sub) => {
      const subErrors = [];
      const v = validate(sub, value, path, subErrors, coerce);
      return { ok: subErrors.length === 0, value: v, errors: subErrors };
    });
    const okCount = results.filter((r) => r.ok).length;
    if (mode === 'any' && okCount === 0) {
      errors.push({ path, message: 'must match at least one schema in anyOf' });
    } else if (mode === 'one' && okCount !== 1) {
      errors.push({ path, message: 'must match exactly one schema in oneOf' });
    } else if (mode === 'all' && okCount !== results.length) {
      for (const r of results) errors.push(...r.errors);
    } else {
      value = results.find((r) => r.ok)?.value ?? value;
    }
    if (errors.length) return value;
  }
  const types = schema.type === undefined ? null
    : (Array.isArray(schema.type) ? schema.type : [schema.type]);
  if (types) {
    const actual = typeOf(value);
    const ok = types.some((t) => t === actual
      || (t === 'number' && actual === 'integer'));
    if (!ok) {
      errors.push({ path, message: `must be ${types.join(' or ')}, got ${actual}` });
      return value;
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push({ path, message: `must be >= ${schema.minimum} (minimum)` });
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push({ path, message: `must be <= ${schema.maximum} (maximum)` });
    }
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) {
      errors.push({ path, message: `must be > ${schema.exclusiveMinimum}` });
    }
    if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) {
      errors.push({ path, message: `must be < ${schema.exclusiveMaximum}` });
    }
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push({ path, message: `must be at least ${schema.minLength} characters` });
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push({ path, message: `must be at most ${schema.maxLength} characters` });
    }
    if (schema.pattern !== undefined) {
      let re = null;
      try { re = new RegExp(schema.pattern); } catch { /* 坏 pattern fail-closed */ }
      if (!re || !re.test(value)) {
        errors.push({ path, message: `must match pattern ${schema.pattern}` });
      }
    }
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push({ path, message: `must have at least ${schema.minItems} items` });
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      errors.push({ path, message: `must have at most ${schema.maxItems} items` });
    }
    if (schema.items) {
      value = value.map((item, i) => validate(
        schema.items, item, `${path}/${i}`, errors, coerce));
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const props = schema.properties || {};
    const required = new Set(schema.required || []);
    const out = {};
    for (const [key, v] of Object.entries(value)) {
      const childPath = `${path}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`;
      if (v === null && coerce && !required.has(key) && key in props) {
        continue; // 可选属性 null = 未提供（pi coerce 同口径）
      }
      if (v === '' && coerce && !required.has(key) && props[key]?.type === 'string') {
        continue; // 差分对齐 tool-layer：可选空串 = 未提供
      }
      if (key in props) {
        out[key] = validate(props[key], v, childPath, errors, coerce);
      } else if (schema.additionalProperties === false) {
        errors.push({ path: childPath, message: `additional property "${key}" not allowed` });
      } else if (schema.additionalProperties
        && typeof schema.additionalProperties === 'object') {
        out[key] = validate(schema.additionalProperties, v, childPath, errors, coerce);
      } else {
        out[key] = v;
      }
    }
    for (const key of required) {
      if (!(key in out) && value[key] === undefined) {
        errors.push({ path, message: `missing required property "${key}"` });
      }
    }
    if (schema.minProperties !== undefined
      && Object.keys(out).length < schema.minProperties) {
      errors.push({ path, message: `must have at least ${schema.minProperties} properties` });
    }
    if (schema.maxProperties !== undefined
      && Object.keys(out).length > schema.maxProperties) {
      errors.push({ path, message: `must have at most ${schema.maxProperties} properties` });
    }
    value = out;
  }
  return value;
}

export function compile(schema, options = {}) {
  const coerce = options.coerce !== false;
  return {
    parse(value) {
      const errors = [];
      const out = validate(schema, value, '', errors, coerce);
      return errors.length ? { ok: false, errors } : { ok: true, value: out };
    },
  };
}
