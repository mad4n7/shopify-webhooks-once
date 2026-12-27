import crypto from 'node:crypto';
import express from 'express';
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';

const secret = process.env.SHOPIFY_CLIENT_SECRET;
if (!secret) throw new Error('SHOPIFY_CLIENT_SECRET is not set');

const sqs = new SQSClient({ maxAttempts: 2 });
const app = express();

function isFromShopify(rawBody: Buffer, header = '') {
  const expected = crypto.createHmac('sha256', secret!).update(rawBody).digest();
  const actual = Buffer.from(header, 'base64');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

app.post('/webhooks', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !isFromShopify(req.body, req.get('X-Shopify-Hmac-Sha256'))) {
    return res.sendStatus(401);
  }
  try {
    await sqs.send(
      new SendMessageCommand({
        QueueUrl: process.env.QUEUE_URL,
        MessageBody: JSON.stringify({
          webhookId: req.get('X-Shopify-Webhook-Id'),
          shop: req.get('X-Shopify-Shop-Domain'),
          topic: req.get('X-Shopify-Topic'),
          payload: JSON.parse(req.body.toString('utf8')),
        }),
      }),
      { abortSignal: AbortSignal.timeout(3000) },
    );
    res.sendStatus(200); // Only now is the event safe with us.
  } catch (error) {
    console.error('Could not queue webhook', error);
    res.sendStatus(500); // Shopify will send it again.
  }
});

app.listen(Number(process.env.PORT ?? 3000));
