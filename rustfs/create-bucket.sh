#!/bin/sh
# Crea el bucket justifications si no existe.

set -eu

ENDPOINT=${ENDPOINT:-http://127.0.0.1:9000}

MAX_TRIES=30
tries=0
until aws --cli-connect-timeout 2 --cli-read-timeout 2 --endpoint-url "$ENDPOINT" s3 ls >/dev/null 2>&1; do
  tries=$((tries + 1))
  if [ "$tries" -ge "$MAX_TRIES" ]; then
    echo "create-bucket: RustFS no responde a S3 en $ENDPOINT tras $MAX_TRIES intentos" >&2
    exit 1
  fi
  sleep 1
done

aws --endpoint-url "$ENDPOINT" s3api head-bucket --bucket justifications >/dev/null 2>&1 \
  || aws --endpoint-url "$ENDPOINT" s3 mb s3://justifications
