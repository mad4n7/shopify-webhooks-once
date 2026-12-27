// Needs: an SQS endpoint (ElasticMQ works) and an empty MySQL database. See README.md.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { CreateQueueCommand, GetQueueAttributesCommand, SQSClient } from '@aws-sdk/client-sqs';
import mysql, { type RowDataPacket } from 'mysql2/promise';

const sqs = new SQSClient();
const db = await mysql.createConnection({ uri: process.env.DATABASE_URL, multipleStatements: true });
const run = Date.now();
const env = { ...process.env, SHOPIFY_CLIENT_SECRET: 'test-secret', PORT: '3999', QUEUE_URL: '' };
const children: ChildProcess[] = [];
let dlqUrl = '';
const silent = createServer(() => {}); // A queue that accepts connections and never answers.
const start = (file: string, extra = {}) => {
  const c = spawn('node', [file], { env: { ...env, ...extra }, stdio: process.env.DEBUG ? 'inherit' : 'ignore' });
  children.push(c);
};

before(async () => {
  await db.query('DROP TABLE IF EXISTS webhook_deliveries, orders;' + readFileSync('schema.sql', 'utf8'));
  dlqUrl = (await sqs.send(new CreateQueueCommand({ QueueName: `dead-${run}` }))).QueueUrl!;
  const arn = (await sqs.send(new GetQueueAttributesCommand({ QueueUrl: dlqUrl, AttributeNames: ['QueueArn'] }))).Attributes!.QueueArn;
  env.QUEUE_URL = (await sqs.send(new CreateQueueCommand({
    QueueName: `orders-${run}`,
    Attributes: { VisibilityTimeout: '1', RedrivePolicy: JSON.stringify({ deadLetterTargetArn: arn, maxReceiveCount: '5' }) },
  }))).QueueUrl!;
  start('src/server.ts');
  silent.listen(3997, '127.0.0.1');
  start('src/server.ts', { PORT: '3998', QUEUE_URL: 'http://127.0.0.1:3997/000000000000/orders' });
  for (let i = 0; i < 3; i++) start('src/worker.ts');
  await sleep(2000);
});
after(async () => { children.forEach((c) => c.kill()); silent.close(); await db.end(); });

function deliver(orderId: string, webhookId: string, { secret = 'test-secret', port = 3999, extra = {} } = {}) {
  const body = JSON.stringify({ admin_graphql_api_id: orderId, note: 'olá ✓', ...extra });
  return fetch(`http://127.0.0.1:${port}/webhooks`, {
    method: 'POST', body,
    headers: {
      'Content-Type': 'application/json', 'X-Shopify-Topic': 'orders/create', 'X-Shopify-Shop-Domain': 'test.myshopify.com',
      'X-Shopify-Webhook-Id': webhookId, 'X-Shopify-Hmac-Sha256': crypto.createHmac('sha256', secret).update(body).digest('base64'),
    },
  });
}
async function count(table: string, where: string, value: string) {
  const [rows] = await db.query<RowDataPacket[]>(`SELECT COUNT(*) n FROM ${table} WHERE ${where} = ?`, [value]);
  return Number(rows[0].n);
}
async function until(check: () => Promise<boolean>, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await check()) return;
  assert.fail('timed out');
}
const drained = () => until(async () => {
  const a = (await sqs.send(new GetQueueAttributesCommand({ QueueUrl: env.QUEUE_URL, AttributeNames: ['All'] }))).Attributes!;
  return a.ApproximateNumberOfMessages === '0' && a.ApproximateNumberOfMessagesNotVisible === '0';
});

test('20 copies of one delivery at the same time save one order', async () => {
  const replies = await Promise.all(Array.from({ length: 20 }, () => deliver('order-1', 'hook-1')));
  assert.ok(replies.every((r) => r.status === 200));
  await drained();
  assert.equal(await count('orders', 'order_id', 'order-1'), 1);
  assert.equal(await count('webhook_deliveries', 'webhook_id', 'hook-1'), 1);
});
test('one order under two webhook ids is saved once', async () => {
  await Promise.all([deliver('order-2', 'hook-2a'), deliver('order-2', 'hook-2b')]);
  await drained();
  assert.equal(await count('orders', 'order_id', 'order-2'), 1);
});
test('a wrong signature is rejected', async () => {
  assert.equal((await deliver('order-3', 'hook-3', { secret: 'wrong' })).status, 401);
});
test('if the queue hangs, Shopify gets a 500 within 5 seconds', async () => {
  const t = Date.now();
  assert.equal((await deliver('order-4', 'hook-4', { port: 3998 })).status, 500);
  assert.ok(Date.now() - t < 5000);
});
test('a failure does not lose the order: the retry saves it', async () => {
  await db.query('RENAME TABLE orders TO orders_away'); // Fails after the webhook id was claimed.
  await deliver('order-5', 'hook-5');
  await sleep(1500);
  await db.query('RENAME TABLE orders_away TO orders');
  await until(async () => (await count('orders', 'order_id', 'order-5')) === 1);
});
test('a message that always fails ends in the dead-letter queue', async () => {
  await deliver('x'.repeat(100), 'hook-6'); // Too long for order_id.
  await until(async () => (await sqs.send(new GetQueueAttributesCommand({ QueueUrl: dlqUrl, AttributeNames: ['All'] }))).Attributes!.ApproximateNumberOfMessages === '1', 25000);
  assert.equal(await count('webhook_deliveries', 'webhook_id', 'hook-6'), 0);
});
test('a 300 KB order is accepted', async () => {
  assert.equal((await deliver('order-7', 'hook-7', { extra: { pad: 'a'.repeat(300_000) } })).status, 200);
  await until(async () => (await count('orders', 'order_id', 'order-7')) === 1);
});
