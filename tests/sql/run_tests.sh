#!/bin/bash
set -e
./run_db.sh galeri_test >/dev/null 2>&1 || ./run_db.sh galeri_test
# migration twice = idempotent
su postgres -c "psql -v ON_ERROR_STOP=1 -q -d galeri_test -f /home/claude/incir-galeri/supabase/20261222000004_galeri.sql" >/dev/null 2>&1 && echo "PASS|Kurulum|Galeri kurulumu iki kez çalışınca hata vermez" || echo "FAIL|Kurulum|tekrar çalıştırma"
su postgres -c "psql -v ON_ERROR_STOP=1 -q -d galeri_test -f /home/claude/testenv/10_harness.sql" >/dev/null
su postgres -c "psql -v ON_ERROR_STOP=1 -q -d galeri_test -f /home/claude/testenv/galeri_tests.sql" 2>&1 | grep -v NOTICE || true
su postgres -c "psql -d galeri_test -Atc \"select case when ok then 'PASS' else 'FAIL' end, area, name, detail from t.results order by id\""
