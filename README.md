# Process each Shopify order webhook once

Example code for the tutorial. Node 24+, SQS, MySQL 8.

    npm install
    docker run -d --name wh-sqs -p 9324:9324 softwaremill/elasticmq-native
    docker run -d --name wh-db -p 3399:3306 -e MYSQL_ROOT_PASSWORD=test -e MYSQL_DATABASE=webhooks mysql:8.4
    export AWS_ENDPOINT_URL=http://localhost:9324 AWS_REGION=us-east-1 AWS_ACCESS_KEY_ID=x AWS_SECRET_ACCESS_KEY=x
    export DATABASE_URL=mysql://root:test@127.0.0.1:3399/webhooks
    npm test

The tests send signed requests the way Shopify does; they do not contact Shopify.
The tests drop and recreate the two tables, so point DATABASE_URL at an empty database.
