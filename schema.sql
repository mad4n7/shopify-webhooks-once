CREATE TABLE webhook_deliveries (
  webhook_id  VARCHAR(64) PRIMARY KEY,
  received_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE orders (
  shop     VARCHAR(255) NOT NULL,
  order_id VARCHAR(64)  NOT NULL,
  payload  JSON         NOT NULL,
  status   VARCHAR(20)  NOT NULL DEFAULT 'pending',
  PRIMARY KEY (shop, order_id)
);
