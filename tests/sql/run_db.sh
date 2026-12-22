#!/bin/bash
set -e
DB=${1:-galeri_test}
cd /home/claude/testenv
su postgres -c "dropdb --if-exists $DB" && su postgres -c "createdb $DB"
P="psql -v ON_ERROR_STOP=1 -q -d $DB"
su postgres -c "$P -f /home/claude/testenv/00_stub.sql" 2>/dev/null || true
for f in /home/claude/incir-ajanda/supabase/migrations/*.sql /home/claude/incir-galeri/supabase/20261222000004_galeri.sql; do su postgres -c "$P -f $f" || { echo "FAILED $f"; exit 1; }; done
echo migrated
