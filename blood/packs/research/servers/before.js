// Runs in every page and every worker before anything of theirs. What goes over one of these lines can't be shown to anybody
// before it goes, so there are none: a page finds a line that broke at once, and most of them ask in the usual way then.
(() => {
  const broken = (name, more) => class extends EventTarget {
    constructor(url) { super(); this.url = String(url); this.readyState = 3; this.bufferedAmount = 0; this.protocol = this.extensions = ""; this.binaryType = "blob"; Object.assign(this, more);
      setTimeout(() => { for (const t of ["error", "close"]) { const e = Object.assign(new Event(t), t === "close" ? { code: 1006, reason: "", wasClean: false } : {}); this.dispatchEvent(e); if (typeof this["on" + t] === "function") this["on" + t](e); } }, 50); }
    send() { throw new DOMException(name + " is closed", "InvalidStateError"); }
    close() {}
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  };
  const put = (name, value) => { try { Object.defineProperty(globalThis, name, { value, writable: false, configurable: false, enumerable: false }); } catch {} };
  put("WebSocket", broken("WebSocket", { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 }));
  for (const name of ["WebSocketStream", "WebTransport", "RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel"]) if (name in globalThis) put(name, undefined);
})();
