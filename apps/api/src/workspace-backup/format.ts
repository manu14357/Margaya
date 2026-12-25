// The workspace backup archive. A ZIP made for restoring, not for reading:
//
//   manifest.json            format, version, workspace, people, counts
//   data/<table>/<n>.json    rows of one table, by SQL column name
//   files/<table>/<row id>   stored files, when the backup includes them
//   README.md
//
// The version is a whole number. Restore refuses an archive whose version
// is newer than the one it knows: an older Margaya can't tell what a newer
// one meant. Adding a table or a column keeps the version (restore ignores
// columns it doesn't know and fills missing ones with their defaults);
// renaming or changing the meaning of one needs a new version.
//
// Version 2: supplier_bill rows may be credits (kind credit). An older
// Margaya would drop the column and restore a credit as a bill to pay. A
// backup without credits means the same to both, so it stays version 1 and
// an older Margaya still takes it.

export const BACKUP_FORMAT = "margaya.workspace-backup";
/** The newest version this server reads. */
export const BACKUP_VERSION = 2;

/** The lowest version that says what the archive holds. */
export const backupVersion = (holds: { supplierCredits: boolean }) =>
  holds.supplierCredits ? 2 : 1;

/** Rows per data file; files stay small, so restore reads one at a time. */
export const ROWS_PER_FILE = 1000;
/** A data file is closed early once its JSON passes this size. */
export const BYTES_PER_DATA_FILE = 8 * 1024 * 1024;

export type BackupPerson = {
  id: string;
  name: string;
  /** Null for people without an email (floor operators). */
  email: string | null;
  role: string;
};

export type BackupManifest = {
  format: typeof BACKUP_FORMAT;
  version: number;
  createdAt: string;
  workspace: {
    id: string;
    name: string;
    slug: string;
    description: string | null;
    timezone: string;
    workingDays: number[];
    holidays: string[];
    memberEmailVisibility: string;
    // Missing in backups made before workspace types existed.
    kind?: string;
  };
  requestedBy: string;
  includeFiles: boolean;
  people: BackupPerson[];
  tables: Record<string, { rows: number; files: string[] }>;
  files: { stored: number; missing: number; bytes: number };
  leftOut: readonly string[];
};

export const backupReadme = (version: number) => `# Margaya workspace backup

Format: ${BACKUP_FORMAT}, version ${version}.

Restore this file into a new workspace from Settings → Workspace → Backups
("Restore a backup"). A restore never changes an existing workspace.

| Path | Contains |
| --- | --- |
| manifest.json | Format, version, the workspace's settings, its people and counts |
| data/<table>/<n>.json | The rows of one table, by column name |
| files/<table>/<id> | Stored files, when the backup was made with files |

Left out on purpose: passwords, sessions, API keys, webhook and integration
secrets, sign-in settings, public links, other people's private pages, the
trash, notifications and personal settings.

This archive holds your workspace's data, including member names and email
addresses. Keep it somewhere safe.
`;
