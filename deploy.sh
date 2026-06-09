#!/usr/bin/env bash
set -euo pipefail

cd /home/ubuntu/helloquittex

rm -rf .next
npm run build

rm -rf /var/www/openportability/_next/static/*
cp -R .next/static/* /var/www/openportability/_next/static/
chmod -R u=rwX,g=rX,o=rX /var/www/openportability/_next/static

sudo systemctl restart openportability-app.service
