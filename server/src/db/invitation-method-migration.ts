import type Database from 'better-sqlite3';
import type { MigrationStep } from './schema-migrator.js';

/**
 * A payment may be an invitation: the organiser waives the share, a payment of 0 cents with method
 * "invitacion". SQLite cannot change a CHECK in
 * place, so a `payments` table that does not yet allow one is rebuilt with its rows and indexes.
 * A file created by the current schema already allows it, so the step checks first.
 */
export class InvitationMethodMigration implements MigrationStep {
  readonly version = 8;

  apply(conn: Database.Database): void {
    const row = conn
      .prepare("SELECT sql FROM sqlite_master WHERE name = 'payments'")
      .get() as { sql: string } | undefined;
    if (!row || row.sql.includes('amount_cents >= 0')) return;
    conn.exec(`
ALTER TABLE payments RENAME TO payments_old;
CREATE TABLE payments (
  id                    INTEGER PRIMARY KEY,
  game_id               INTEGER NOT NULL REFERENCES games(id)   ON DELETE CASCADE,
  holder_player_id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  beneficiary_player_id INTEGER REFERENCES players(id) ON DELETE CASCADE,
  guest_ordinal         INTEGER CHECK (guest_ordinal > 0),
  payer_player_id       INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  amount_cents          INTEGER NOT NULL CHECK (amount_cents >= 0),   -- 0: an invitation
  paid_on               TEXT    NOT NULL,
  method                TEXT    NOT NULL DEFAULT 'otro'
                        CHECK (method IN ('efectivo', 'bizum', 'otro', 'invitacion')),
  bizum_id              INTEGER REFERENCES bizums(id),   -- the Bizum that paid it; null for a manual payment
  CHECK ((beneficiary_player_id IS NULL) != (guest_ordinal IS NULL))
);
INSERT INTO payments SELECT id, game_id, holder_player_id, beneficiary_player_id,
  guest_ordinal, payer_player_id, amount_cents, paid_on, method, bizum_id
  FROM payments_old;
DROP TABLE payments_old;
CREATE INDEX IF NOT EXISTS idx_payments_game  ON payments(game_id);
CREATE INDEX IF NOT EXISTS idx_payments_payer ON payments(payer_player_id);
CREATE INDEX IF NOT EXISTS idx_payments_beneficiary ON payments(beneficiary_player_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_player
  ON payments(game_id, beneficiary_player_id) WHERE beneficiary_player_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_guest
  ON payments(game_id, holder_player_id, guest_ordinal) WHERE guest_ordinal IS NOT NULL;
    `);
  }
}
