/* XOR + base64 decoder. Gizlemedir, güvenlik değildir. */
(function () {
  function decode(key, b64) {
    var raw = Uint8Array.from(atob(b64), function (c) { return c.charCodeAt(0); });
    var k = new TextEncoder().encode(key);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw[i] ^ k[i % k.length];
    return new TextDecoder('utf-8').decode(out);
  }
  window.CengoraGameData = {
    decode: decode,
    object: function (payload) { return JSON.parse(decode(payload.key, payload.data)); }
  };
})();
