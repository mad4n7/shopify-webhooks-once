import { DeleteMessageCommand, ReceiveMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import mysql from 'mysql2/promise';
import { processOrder } from './process-order.ts';

const QueueUrl = process.env.QUEUE_URL;
const sqs = new SQSClient();
// FOUND_ROWS off: an ignored duplicate must report 0 affected rows.
const db = mysql.createPool({ uri: process.env.DATABASE_URL, flags: ['-FOUND_ROWS'] });

while (true) {
  const { Messages = [] } = await sqs.send(
    new ReceiveMessageCommand({ QueueUrl, MaxNumberOfMessages: 10, WaitTimeSeconds: 20 }),
  );
  await Promise.all(
    Messages.map(async (message) => {
      try {
        const saved = await processOrder(db, JSON.parse(message.Body!));
        console.log(saved ? 'saved' : 'duplicate, skipped');
        await sqs.send(new DeleteMessageCommand({ QueueUrl, ReceiptHandle: message.ReceiptHandle }));
      } catch (error) {
        // Not deleted, so SQS delivers it again, then moves it to the dead-letter queue.
        console.error('Failed, will retry', error);
      }
    }),
  );
}
