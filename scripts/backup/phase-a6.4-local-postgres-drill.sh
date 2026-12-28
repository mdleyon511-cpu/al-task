#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

# Deliberately limited to the ephemeral GitHub Actions postgres:17.12 service.
# It does not read Supabase credentials or connect to an external database.
if [[ "${AL_TASK_A64_ALLOW_LOCAL_DRILL:-}" != "true" ]]; then
  echo "Refusing to run: set AL_TASK_A64_ALLOW_LOCAL_DRILL=true only in the disposable CI job." >&2
  exit 2
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker CLI is required to address the ephemeral PostgreSQL service container." >&2
  exit 2
fi

mapfile -t containers < <(docker ps --filter "ancestor=postgres:17.12" --format "{{.ID}}")
if [[ "${#containers[@]}" -ne 1 ]]; then
  echo "Expected exactly one running postgres:17.12 service container; found ${#containers[@]}." >&2
  exit 2
fi

container_id="${containers[0]}"
image="$(docker inspect --format '{{.Config.Image}}' "$container_id")"
if [[ "$image" != "postgres:17.12" ]]; then
  echo "Refusing unexpected PostgreSQL service image." >&2
  exit 2
fi

source_db="al_task_a64_source"
restore_db="al_task_a64_restore"
scratch_root="${RUNNER_TEMP:-/tmp}"
scratch_dir="$(mktemp -d "$scratch_root/al-task-a64-restore.XXXXXX")"
archive="$scratch_dir/al-task-synthetic.dump"
checksum_file="$scratch_dir/al-task-synthetic.dump.sha256"
created_source=false
created_restore=false

cleanup() {
  local original_status=$?
  local cleanup_failed=false
  local remaining_databases=""

  trap - EXIT
  set +e

  if [[ "$created_restore" == "true" ]]; then
    docker exec "$container_id" psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres \
      -c "DROP DATABASE IF EXISTS al_task_a64_restore WITH (FORCE)" >/dev/null 2>&1 || cleanup_failed=true
  fi
  if [[ "$created_source" == "true" ]]; then
    docker exec "$container_id" psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres \
      -c "DROP DATABASE IF EXISTS al_task_a64_source WITH (FORCE)" >/dev/null 2>&1 || cleanup_failed=true
  fi

  remaining_databases="$(docker exec "$container_id" psql -X -A -t -U postgres -d postgres \
    -c "SELECT count(*) FROM pg_database WHERE datname IN ('al_task_a64_source','al_task_a64_restore')" 2>/dev/null)"
  if [[ "$remaining_databases" != "0" ]]; then
    echo "Temporary database cleanup verification failed." >&2
    cleanup_failed=true
  fi

  rm -rf -- "$scratch_dir"
  if [[ -e "$scratch_dir" ]]; then
    echo "Temporary archive directory cleanup verification failed." >&2
    cleanup_failed=true
  fi

  if [[ "$cleanup_failed" == "true" ]]; then
    echo "A.6.4 cleanup FAILED; disposable resources may remain in the ephemeral CI service." >&2
    exit 1
  fi

  echo "A.6.4 cleanup verification: both temporary databases and the archive directory were removed."
  exit "$original_status"
}
trap cleanup EXIT

docker exec "$container_id" pg_isready -U postgres -d postgres >/dev/null
server_major="$(docker exec "$container_id" psql -X -A -t -U postgres -d postgres -c "SHOW server_version_num" | cut -c1-2)"
dump_major="$(docker exec "$container_id" pg_dump --version | grep -oE '[0-9]+' | head -n1)"
restore_major="$(docker exec "$container_id" pg_restore --version | grep -oE '[0-9]+' | head -n1)"
if [[ "$server_major" != "17" || "$dump_major" != "17" || "$restore_major" != "17" ]]; then
  echo "PostgreSQL server, pg_dump and pg_restore must all use major version 17." >&2
  exit 2
fi

existing="$(docker exec "$container_id" psql -X -A -t -U postgres -d postgres \
  -c "SELECT count(*) FROM pg_database WHERE datname IN ('al_task_a64_source','al_task_a64_restore')")"
if [[ "$existing" != "0" ]]; then
  echo "Refusing to reuse an existing database; the disposable service must be fresh." >&2
  exit 2
fi

docker exec "$container_id" psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres \
  -c "CREATE DATABASE al_task_a64_source" >/dev/null
created_source=true
docker exec "$container_id" psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres \
  -c "CREATE DATABASE al_task_a64_restore" >/dev/null
created_restore=true

docker exec -i "$container_id" psql -X -v ON_ERROR_STOP=1 -U postgres -d "$source_db" <<'SQL'
CREATE TABLE public.backup_fixture_parent (
  id integer PRIMARY KEY,
  fixture_label text NOT NULL CHECK (fixture_label <> '')
);

CREATE TABLE public.backup_fixture_child (
  id integer PRIMARY KEY,
  parent_id integer NOT NULL REFERENCES public.backup_fixture_parent(id) ON DELETE RESTRICT,
  fixture_payload jsonb NOT NULL
);

ALTER TABLE public.backup_fixture_child ENABLE ROW LEVEL SECURITY;
CREATE POLICY backup_fixture_child_read
  ON public.backup_fixture_child
  FOR SELECT TO PUBLIC
  USING (true);

INSERT INTO public.backup_fixture_parent (id, fixture_label)
VALUES (1, 'synthetic-parent-one'), (2, 'synthetic-parent-two');

INSERT INTO public.backup_fixture_child (id, parent_id, fixture_payload)
VALUES
  (11, 1, '{"kind":"synthetic","case":"alpha"}'),
  (12, 1, '{"kind":"synthetic","case":"beta"}'),
  (13, 2, '{"kind":"synthetic","case":"gamma"}');
SQL

source_counts="$(docker exec "$container_id" psql -X -A -t -F ':' -U postgres -d "$source_db" \
  -c "SELECT (SELECT count(*) FROM public.backup_fixture_parent), (SELECT count(*) FROM public.backup_fixture_child)")"
if [[ "$source_counts" != "2:3" ]]; then
  echo "Synthetic source fixture did not match the expected row counts." >&2
  exit 1
fi

# Custom-format logical archive in a private ephemeral runner directory.
docker exec "$container_id" pg_dump -U postgres --format=custom --no-owner --no-acl \
  --dbname="$source_db" > "$archive"
if [[ ! -s "$archive" ]]; then
  echo "pg_dump produced an empty synthetic archive." >&2
  exit 1
fi

sha256sum "$archive" > "$checksum_file"
sha256sum --check "$checksum_file"
docker exec -i "$container_id" pg_restore --list < "$archive" >/dev/null

# Restore only to the second, freshly-created disposable database.
docker exec -i "$container_id" pg_restore -U postgres --exit-on-error --single-transaction \
  --no-owner --no-acl --dbname="$restore_db" < "$archive"

restored_counts="$(docker exec "$container_id" psql -X -A -t -F ':' -U postgres -d "$restore_db" \
  -c "SELECT (SELECT count(*) FROM public.backup_fixture_parent), (SELECT count(*) FROM public.backup_fixture_child)")"
integrity="$(docker exec "$container_id" psql -X -A -t -U postgres -d "$restore_db" -c "
  SELECT
    (SELECT relrowsecurity::text FROM pg_class WHERE oid = 'public.backup_fixture_child'::regclass)
    || ':' ||
    (SELECT count(*)::text FROM pg_policies
      WHERE schemaname='public' AND tablename='backup_fixture_child'
        AND policyname='backup_fixture_child_read')
    || ':' ||
    (SELECT bool_and(convalidated)::text FROM pg_constraint
      WHERE conrelid='public.backup_fixture_child'::regclass AND contype='f')
    || ':' ||
    (SELECT count(*)::text FROM public.backup_fixture_child
      WHERE fixture_payload->>'kind'='synthetic')
")"

if [[ "$restored_counts" != "2:3" ]]; then
  echo "Restored synthetic row counts did not match the source." >&2
  exit 1
fi
if [[ "$integrity" != "true:1:true:3" ]]; then
  echo "Restored RLS, policy, foreign-key or fixture integrity checks failed." >&2
  exit 1
fi

archive_sha="$(cut -d ' ' -f1 "$checksum_file")"
archive_bytes="$(wc -c < "$archive" | tr -d '[:space:]')"
printf 'A.6.4 local synthetic PostgreSQL 17 backup/restore drill: PASS\n'
printf 'Source rows: %s (parent:child)\n' "$source_counts"
printf 'Restored rows: %s (parent:child)\n' "$restored_counts"
printf 'RLS/policy/FK/synthetic payload invariants: %s\n' "$integrity"
printf 'Archive bytes: %s\n' "$archive_bytes"
printf 'Archive SHA-256: %s\n' "$archive_sha"
printf 'Scope: disposable PostgreSQL service only; no Supabase or Production connection.\n'
