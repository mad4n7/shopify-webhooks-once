import type { Pool, ResultSetHeader } from 'mysql2/promise';

export type Delivery = {
  webhookId: string;
  shop: string;
  topic: string;
  payload: { admin_graphql_api_id: string };
};

/** Returns true if this call saved the order, false if it was a duplicate. */
export async function processOrder(db: Pool, d: Delivery): Promise<boolean> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [claim] = await conn.execute<ResultSetHeader>(
      'INSERT INTO webhook_deliveries (webhook_id) VALUES (?) ON DUPLICATE KEY UPDATE webhook_id = webhook_id',
      [d.webhookId],
    );
    if (claim.affectedRows === 0) {
      await conn.rollback();
      return false; // Same delivery, already processed.
    }

    const [order] = await conn.execute<ResultSetHeader>(
      'INSERT INTO orders (shop, order_id, payload) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE order_id = order_id',
      [d.shop, d.payload.admin_graphql_api_id, JSON.stringify(d.payload)],
    );

    await conn.commit();
    return order.affectedRows === 1; // 0: another delivery already saved this order.
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}
