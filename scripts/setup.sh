#!/bin/bash

set -e

if [ -f .env ]; then
    export $(cat .env | grep -v '^#' | xargs)
fi

if [ -z "$DATABASE_URL" ]; then
    echo "Error: DATABASE_URL not set"
    exit 1
fi

echo "Running database migrations..."
psql "$DATABASE_URL" -f scripts/seed.sql

echo "Database setup completed successfully"
