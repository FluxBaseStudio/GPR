#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

DATA_DIR=${DATA_DIR:-/srv/rude-gift-print/current/data}
BACKUP_DIR=${BACKUP_DIR:-/mnt/rude-gift-print-backups}
AGE_RECIPIENT=${AGE_RECIPIENT:-}

fail() {
  printf 'Backup error: %s\n' "$1" >&2
  exit 1
}

[[ -n "$AGE_RECIPIENT" ]] || fail 'AGE_RECIPIENT is not set.'
[[ "$AGE_RECIPIENT" =~ ^age1[0-9a-z]+$ ]] || fail 'AGE_RECIPIENT must be an age public key in Base32 format.'
[[ "$DATA_DIR" == /* && -d "$DATA_DIR" && ! -L "$DATA_DIR" ]] || fail 'DATA_DIR must be an existing absolute directory, not a symlink.'
[[ "$BACKUP_DIR" == /* && -d "$BACKUP_DIR" && ! -L "$BACKUP_DIR" ]] || fail 'BACKUP_DIR must be an existing absolute directory, not a symlink.'
[[ -f "$DATA_DIR/store.sqlite" && ! -L "$DATA_DIR/store.sqlite" ]] || fail 'DATA_DIR must contain the application SQLite database as a regular file.'

for program in age chmod date find findmnt gzip mktemp mountpoint mv node rm tar tr; do
  command -v "$program" >/dev/null 2>&1 || fail "Required command not found: $program."
done

mountpoint -q -- "$BACKUP_DIR" || fail 'BACKUP_DIR is not a mounted filesystem; refusing to write a backup to the VPS disk.'
backup_filesystem=$(findmnt --noheadings --output FSTYPE --target "$BACKUP_DIR" | tr -d '[:space:]')
case "$backup_filesystem" in
  nfs|nfs4|cifs|smb3|fuse.sshfs|fuse.rclone|fuse.s3fs|fuse.goofys|fuse.blobfuse2)
    ;;
  *)
    fail "BACKUP_DIR must use a supported remote filesystem, not '${backup_filesystem:-unknown}'."
    ;;
esac

timestamp=$(date -u '+%Y%m%dT%H%M%SZ')
backup_name="rude-gift-print-data-${timestamp}-$$.tar.gz.age"
final_file="${BACKUP_DIR}/${backup_name}"
snapshot_dir=''
temporary_file=''

cleanup() {
  if [[ -n "${temporary_file:-}" ]]; then
    rm -f -- "$temporary_file"
  fi
  if [[ -n "${snapshot_dir:-}" && -d "$snapshot_dir" && ! -L "$snapshot_dir" ]]; then
    rm -rf -- "$snapshot_dir"
  fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

snapshot_dir=$(mktemp -d) || fail 'Unable to create a private temporary snapshot directory.'
chmod 0700 "$snapshot_dir"
mkdir -m 0700 "${snapshot_dir}/data"

# Copy private non-database files to local staging. Take the live SQLite database
# separately using SQLite's online backup API so writes during the copy remain safe.
tar --create --file=- --directory="$DATA_DIR" --one-file-system --exclude='./store.sqlite*' . \
  | tar --extract --file=- --directory="${snapshot_dir}/data" --no-same-owner --no-same-permissions

node --input-type=module - "$DATA_DIR/store.sqlite" "${snapshot_dir}/data/store.sqlite" <<'NODE'
import { chmodSync } from 'node:fs';
import { DatabaseSync, backup } from 'node:sqlite';

const [sourcePath, targetPath] = process.argv.slice(2);
const source = new DatabaseSync(sourcePath, { readOnly: true });
try {
  await backup(source, targetPath);
} finally {
  source.close();
}
chmodSync(targetPath, 0o600);
NODE

temporary_file=$(mktemp "${BACKUP_DIR}/.${backup_name}.partial.XXXXXX") || fail 'Unable to create a private temporary backup file.'
tar --create --file=- --directory="${snapshot_dir}/data" --one-file-system . \
  | gzip -n \
  | age --encrypt --recipient "$AGE_RECIPIENT" --output "$temporary_file"

[[ -s "$temporary_file" ]] || fail 'Encrypted backup is empty.'
chmod 0600 "$temporary_file"
mv -- "$temporary_file" "$final_file"
temporary_file=''

# Keep encrypted restore points for a fixed, rolling window. The mountpoint and
# filename checks above prevent pruning files on the VPS or unrelated content.
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'rude-gift-print-data-*.tar.gz.age' -mmin +50400 -print -delete

printf 'Encrypted backup created: %s\n' "$final_file"
