import { SocksClient } from "socks";
import tls from "tls";
import { Agent } from "undici";

const DEFAULT_TIMEOUT = 30_000;

export function createProxiedFetch(proxyString) {
  if (!proxyString) {
    return (url, opts = {}) =>
      fetch(url, {
        ...opts,
        signal: opts.signal ?? AbortSignal.timeout(DEFAULT_TIMEOUT),
      });
  }

  const [host, port] = proxyString.split(":");
  const dispatcher = new Agent({
    connect: async (opts, cb) => {
      try {
        const targetHost = opts.hostname || opts.host;
        const targetPort = Number(opts.port) || 443;
        const { socket } = await SocksClient.createConnection({
          proxy: { host, port: Number(port), type: 5 },
          command: "connect",
          destination: { host: targetHost, port: targetPort },
        });
        const tlsSocket = tls.connect({
          socket,
          servername: targetHost,
          ALPNProtocols: ["http/1.1"],
        });
        tlsSocket.on("secureConnect", () => cb(null, tlsSocket));
        tlsSocket.on("error", (err) => cb(err, null));
      } catch (err) {
        cb(err, null);
      }
    },
  });

  return (url, opts = {}) =>
    fetch(url, {
      ...opts,
      signal: opts.signal ?? AbortSignal.timeout(DEFAULT_TIMEOUT),
      dispatcher,
    });
}
