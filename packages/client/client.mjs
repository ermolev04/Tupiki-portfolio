// Platform adapters supply storage, cryptographic random IDs and fetch.
// Only tokens/device keys go into SecureStore; snapshots/outbox go into local SQLite.
export class GameClient {
  constructor({ baseUrl, secrets, storage, randomId, randomDeviceKey, fetchImpl = globalThis.fetch }) {
    Object.assign(this, { baseUrl: baseUrl.replace(/\/$/, ''), secrets, storage, randomId, randomDeviceKey, fetchImpl });
    this.token = null; this.accountId = null; this.inFlight = false;
  }
  async initialize() {
    this.deviceKey = await this.secrets.get('deviceKey');
    if (!this.deviceKey) { this.deviceKey = this.randomDeviceKey(); await this.secrets.set('deviceKey', this.deviceKey); }
    this.token = await this.secrets.get('token');
    this.accountId = await this.secrets.get('accountId');
    this.recoveryCode = await this.secrets.get('recoveryCode');
  }
  async request(path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let response;
    try { response = await this.fetchImpl(`${this.baseUrl}/api/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal
    });
    const data = await response.json();
    if (!response.ok) {
      const error = new Error(data.message ?? 'Ошибка соединения.'); error.status = response.status; error.code = data.code;
      throw error;
    }
    return data;
    } finally { clearTimeout(timer); }
  }
  async authenticate(mode, fields) {
    const account = await this.request(mode, { ...fields, deviceKey: this.deviceKey });
    this.token = account.token; this.accountId = account.id;
    await this.secrets.set('token', account.token); await this.secrets.set('accountId', account.id);
    if (account.recoveryCode) {
      this.recoveryCode = account.recoveryCode;
      await this.secrets.set('recoveryCode', account.recoveryCode);
    }
    return this.loadState();
  }
  key(name) { return `${this.baseUrl}:${this.accountId}:${name}`; }
  async cacheState(state) {
    await this.storage.set(this.key('state'), JSON.stringify(state));
    if (state.activeBattle) await this.storage.set(this.key('battle'), JSON.stringify(state.activeBattle));
    else if (!state.battleOnAnotherDevice) await this.storage.remove(this.key('battle'));
    return state;
  }
  async loadState() { return this.cacheState(await this.request('state')); }
  async localBattle() { return JSON.parse(await this.storage.get(this.key('battle')) ?? 'null'); }
  async pendingCommand() { return JSON.parse(await this.storage.get(this.key('outbox')) ?? 'null'); }
  async command(kind, payload) {
    if (this.inFlight) throw new Error('Дождитесь завершения предыдущей операции.');
    this.inFlight = true;
    try {
      if (await this.pendingCommand()) throw new Error('Сначала повторите отправку сохранённой операции.');
      const command = { kind, payload, requestId: this.randomId() };
      await this.storage.set(this.key('outbox'), JSON.stringify(command));
      return await this.flush();
    } finally { this.inFlight = false; }
  }
  async retry() {
    if (this.inFlight) throw new Error('Операция уже отправляется.');
    this.inFlight = true;
    try { return await this.flush(); } finally { this.inFlight = false; }
  }
  async flush() {
    const pending = await this.pendingCommand();
    if (!pending) return { state: await this.loadState(), event: { type: 'refresh' } };
    let result;
    try { result = await this.request('command', pending); }
    catch (error) {
      // Invalid requests are final. Network/5xx/401 need retry or reauthentication.
      if (error.status >= 400 && error.status < 500 && ![401, 429].includes(error.status)) await this.storage.remove(this.key('outbox'));
      throw error;
    }
    // Persist a response before removing its request: a crash between these is safe to retry.
    await this.cacheState(result.state);
    await this.storage.remove(this.key('outbox'));
    // A retried response may be old; get current authoritative state before enabling actions.
    result.state = await this.loadState();
    return result;
  }
  async logout() {
    this.token = null; await this.secrets.remove('token');
    // Do not erase local battles or pending commands when a session is revoked.
  }
}
