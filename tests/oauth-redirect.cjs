// Preloaded into the test server only (NODE_OPTIONS). Sends the OAuth
// providers' HTTPS hosts to the loopback mock in oauth-linking-flow.mjs, so
// NextAuth's own callback code runs unchanged.
const http = require("node:http");
const https = require("node:https");

const HOSTS = new Set([
  "accounts.google.com", "oauth2.googleapis.com", "classroom.googleapis.com",
  "github.com", "api.github.com",
]);
const request = https.request;
https.request = (url, options, callback) => {
  const target = typeof url === "string" ? new URL(url) : url;
  if (!HOSTS.has(target.hostname)) return request(url, options, callback);
  return http.request(process.env.OAUTH_MOCK_ORIGIN + target.pathname, options, callback);
};
