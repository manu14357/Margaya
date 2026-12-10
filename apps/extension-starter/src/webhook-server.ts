import { createServer } from "node:http";
import { createDeliveryLog, verifyDelivery } from "./webhook.ts";

// Receives Margaya workspace webhooks: checks the signature on the raw body,
// skips repeats, answers 2xx at once and does the work afterwards.

const secret = process.env.MARGAYA_WEBHOOK_SECRET?.trim();
if (!secret) {
  throw new Error(
    "Set MARGAYA_WEBHOOK_SECRET to the secret shown when the webhook was created.",
  );
}
const port = Number(process.env.PORT ?? 8787);
const MAX_BODY_BYTES = 1024 * 1024;
const deliveries = createDeliveryLog();

const header = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

createServer((request, response) => {
  if (request.method !== "POST") {
    response.writeHead(405).end();
    return;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  request.on("data", (chunk: Buffer) => {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      response.writeHead(413).end();
      request.destroy();
      return;
    }
    chunks.push(chunk);
  });
  request.on("end", () => {
    if (response.headersSent) return;
    const rawBody = Buffer.concat(chunks).toString("utf8");
    const verdict = verifyDelivery({
      secret,
      timestamp: header(request.headers["x-margaya-timestamp"]),
      signature: header(request.headers["x-margaya-signature-256"]),
      rawBody,
    });
    if (!verdict.ok) {
      response.writeHead(401).end();
      console.warn(`Refused a delivery: ${verdict.reason}`);
      return;
    }
    const deliveryId = header(request.headers["x-margaya-delivery"]) ?? "";
    response.writeHead(204).end();
    if (!deliveryId || !deliveries.firstTime(deliveryId)) return;
    const event = header(request.headers["x-margaya-event"]);
    setImmediate(() => {
      console.log(`Event ${event} (${deliveryId}):`, JSON.parse(rawBody));
    });
  });
}).listen(port, () => {
  console.log(`Listening for Margaya webhooks on http://localhost:${port}`);
});
