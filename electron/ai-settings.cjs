const fs = require('node:fs/promises');
const path = require('node:path');
const providers = require('../shared/providers.json');

async function createSettingsStore(directory, safeStorage) {
  const file = path.join(directory, 'ai-settings.json');
  let settings = { provider: 'custom', baseUrl: '', model: '', reviewModel: '', detail: 'brief', answerPriority: 'source', checkMethods: { single: 'reference', multiple: 'reference', judgment: 'reference', blank: 'reference', 'short-answer': 'reference' } };
  let key = '', encrypted = '', keyStorage = 'missing';
  try {
    const saved = JSON.parse(await fs.readFile(file, 'utf8'));
    settings = validateSettings(saved, settings);
    if (!saved.provider) settings.provider = providers.find(provider => provider.baseUrl && settings.baseUrl.startsWith(provider.baseUrl))?.id ?? 'custom';
    if (typeof saved.encryptedKey === 'string' && saved.encryptedKey.length < 20000) {
      encrypted = saved.encryptedKey;
      if (encrypted && await safeStorage.isAsyncEncryptionAvailable()) {
        const result = await safeStorage.decryptStringAsync(Buffer.from(encrypted, 'base64'));
        key = typeof result.result === 'string' ? result.result : '';
        keyStorage = key ? 'encrypted' : 'missing';
      }
    }
  } catch { /* A fresh configuration remains available. */ }
  const publicSettings = () => ({ ...settings, hasKey: Boolean(key), keyLength: key.length, keyStorage });
  return {
    publicSettings,
    credentials: () => ({ ...settings, apiKey: key }),
    async save(value) {
      const next = validateSettings(value, settings);
      const providerChanged = next.provider !== settings.provider;
      if (providerChanged || next.model !== settings.model) next.reviewModel = '';
      const nextKey = typeof value.apiKey === 'string' && value.apiKey.trim() ? value.apiKey.trim() : value.clearKey || providerChanged ? '' : key;
      if (nextKey.length > 8192 || /[\r\n]/.test(nextKey)) throw new Error('API Key 格式有误');
      let nextEncrypted = value.clearKey || providerChanged ? '' : encrypted;
      let storage = nextKey ? 'session' : 'missing';
      if (nextKey && await safeStorage.isAsyncEncryptionAvailable()) {
        nextEncrypted = (await safeStorage.encryptStringAsync(nextKey)).toString('base64');
        storage = 'encrypted';
      } else if (typeof value.apiKey === 'string' && value.apiKey.trim()) nextEncrypted = '';
      await fs.mkdir(directory, { recursive: true });
      const temporary = file + '.tmp';
      await fs.writeFile(temporary, JSON.stringify({ ...next, encryptedKey: nextEncrypted }), { mode: 0o600 });
      await fs.rename(temporary, file);
      settings = next; key = nextKey; encrypted = nextEncrypted; keyStorage = storage;
      return publicSettings();
    },
  };
}

function validateSettings(value, previous) {
  if (!value || typeof value !== 'object') throw new Error('设置格式有误');
  const result = { ...previous };
  if (value.provider !== undefined) {
    if (!providers.some(provider => provider.id === value.provider)) throw new Error('服务商有误');
    result.provider = value.provider;
  }
  for (const field of ['baseUrl', 'model', 'reviewModel']) if (value[field] !== undefined) {
    if (typeof value[field] !== 'string' || value[field].length > (field === 'baseUrl' ? 2000 : 200) || /[\r\n\x00]/.test(value[field])) throw new Error('API 设置格式有误');
    result[field] = value[field].trim();
  }
  if (result.baseUrl) {
    let url;
    try { url = new URL(result.baseUrl); } catch { throw new Error('请填写有效的 API 地址'); }
    if (!(url.protocol === 'https:' || url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) || url.username || url.password || url.search || url.hash) throw new Error('远程 API 使用 HTTPS，本机服务可使用 HTTP');
    result.baseUrl = url.href.replace(/\/+$/, '');
  }
  if (value.detail !== undefined) {
    if (!['answer', 'brief', 'detailed'].includes(value.detail)) throw new Error('解析档位有误');
    result.detail = value.detail;
  }
  if (value.answerPriority !== undefined) {
    if (!['source', 'ai', 'ask'].includes(value.answerPriority)) throw new Error('答案冲突设置有误');
    result.answerPriority = value.answerPriority;
  }
  if (value.checkMethods !== undefined) {
    if (!value.checkMethods || typeof value.checkMethods !== 'object') throw new Error('检查方法有误');
    result.checkMethods = { ...previous.checkMethods };
    for (const kind of ['single', 'multiple', 'judgment', 'blank', 'short-answer']) {
      const method = value.checkMethods[kind];
      if (method === undefined) continue;
      if (!['reference', 'mixed'].includes(method)) throw new Error('检查方法有误');
      result.checkMethods[kind] = method;
    }
  }
  return result;
}

module.exports = { createSettingsStore };
