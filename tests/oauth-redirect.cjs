// Preloaded into the test server only (NODE_OPTIONS). Sends the OAuth
// providers' HTTPS hosts to the loopback mock in oauth-linking-flow.mjs, so
// NextAuth's own callback code runs unchanged. Anything else addressed to a
// provider is refused, so a test can never reach the real one.
const http = require("node:http");
const https = require("node:https");

const HOSTS = new Set([
  "accounts.google.com", "oauth2.googleapis.com", "classroom.googleapis.com",
  "github.com", "api.github.com",
]);
const PROVIDER = /(^|\.)(google\.com|googleapis\.com|github\.com)$/;
const request = https.request;
https.request = (url, options, callback) => {
  const target = typeof url === "string" ? new URL(url) : url;
  const host = target.hostname ?? target.host ?? "";
  if (!HOSTS.has(host)) {
    if (PROVIDER.test(host)) throw new Error("Not mocked: " + host);
    return request(url, options, callback);
  }
  return http.request(process.env.OAUTH_MOCK_ORIGIN + target.pathname, options, callback);
};

const fetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const { hostname } = new URL(input.url ?? input);
  if (PROVIDER.test(hostname)) throw new Error("Not mocked: " + hostname);
  return fetch(input, init);
};
