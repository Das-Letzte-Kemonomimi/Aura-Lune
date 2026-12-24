// The part of the W3C WebDriver protocol the media script needs, over `fetch`.

export class WebDriver {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.sessionId = null;
  }

  async request(method, path, body) {
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    });
    const { value } = await response.json();
    if (!response.ok) throw new Error(`WebDriver ${method} ${path}: ${value?.error}: ${value?.message}`);
    return value;
  }

  command(method, path, body) {
    return this.request(method, `/session/${this.sessionId}${path}`, body);
  }

  /** Starts the app and connects to its window. */
  async start(binary, args = []) {
    const { sessionId } = await this.request('POST', '/session', {
      capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary, args } } },
    });
    this.sessionId = sessionId;
    await this.command('POST', '/timeouts', { script: 30_000, pageLoad: 60_000, implicit: 0 });
  }

  /** Closes the app. */
  async stop() {
    if (!this.sessionId) return;
    await this.command('DELETE', '').catch(() => {});
    this.sessionId = null;
  }

  /** Runs `fn` in the page; it may return a promise. Arguments and result must be JSON. */
  async run(fn, ...args) {
    const script = `
      const done = arguments[arguments.length - 1];
      Promise.resolve()
        .then(() => (${fn})(...Array.prototype.slice.call(arguments, 0, -1)))
        .then((value) => done({ value: value ?? null }), (e) => done({ error: String(e?.message ?? JSON.stringify(e)) }));`;
    const { value, error } = await this.command('POST', '/execute/async', { script, args });
    if (error) throw new Error(`In the page: ${error}`);
    return value;
  }

  /** Calls a Tauri command of the app. */
  invoke(name, args = {}) {
    return this.run((cmd, payload) => window.__TAURI_INTERNALS__.invoke(cmd, payload), name, args);
  }

  async waitFor(what, fn, { args = [], timeout = 20_000 } = {}) {
    const deadline = Date.now() + timeout;
    for (;;) {
      const value = await this.run(fn, ...args).catch(() => null);
      if (value) return value;
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  /** Moves the pointer, e.g. into a corner where it neither hovers nor shows a tooltip. */
  async movePointer(x, y) {
    const move = { type: 'pointerMove', duration: 0, x, y };
    await this.command('POST', '/actions', {
      actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [move] }],
    });
  }

  /** The visible page as a PNG. */
  async screenshot() {
    return Buffer.from(await this.command('GET', '/screenshot'), 'base64');
  }
}
