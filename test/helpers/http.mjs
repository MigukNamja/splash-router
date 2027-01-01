import { bodyOf } from "../../src/http.mjs";

export function sendJson(res, status, payload) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(payload));
}

export function readBodyText(req) {
  return bodyOf(req).then((buf) => buf.toString() || "{}");
}
