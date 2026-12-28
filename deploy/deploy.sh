#!/bin/bash
set -euo pipefail
cd /opt/siteflow
export AWS_DEFAULT_REGION=ap-southeast-2
IMAGE=$1

# certificate that proves we're really talking to our RDS
curl -sSf -o rds.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
chmod 644 rds.pem

umask 077
aws ssm get-parameters-by-path --path /siteflow/prod/ --with-decryption \
  --query 'Parameters[].[Name,Value]' --output text |
  while IFS=$'\t' read -r n v; do echo "${n##*/}=$v"; done > .env
echo "APP_IMAGE=$IMAGE" >> .env

REGISTRY=${IMAGE%%/*}
aws ecr get-login-password | docker login -u AWS --password-stdin $REGISTRY

# first deploy only: prepare the database (extensions)
if [ ! -f .db_ready ]; then
  docker run --rm --env-file .env -e PGSSLROOTCERT=/rds.pem \
    -v "$PWD/rds.pem:/rds.pem:ro" -v "$PWD/init.sql:/init.sql:ro" \
    pgvector/pgvector:pg17 sh -c 'psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f /init.sql'
  touch .db_ready
fi

# every deploy: apply any new migrations
echo "Running database migrations..."
docker run --rm --env-file .env \
  -e NODE_EXTRA_CA_CERTS=/certs/rds.pem \
  -v "$PWD/rds.pem:/certs/rds.pem:ro" \
  "$IMAGE-migrate"

docker compose -f compose.prod.yml pull
docker compose -f compose.prod.yml up -d
docker image prune -af