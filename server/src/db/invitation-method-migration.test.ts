import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { InvitationMethodMigration } from './invitation-method-migration.js';

const OLD = `
  CREATE TABLE players (id INTEGER PRIMARY KEY);
  CREATE TABLE games (id INTEGER PRIMARY KEY);
  CREATE TABLE bizums (id INTEGER PRIMARY KEY);
  CREATE TABLE payments (
    id INTEGER PRIMARY KEY,
    game_id INTEGER NOT NULL REFERENCES games(id),
    holder_player_id INTEGER NOT NULL REFERENCES players(id),
    beneficiary_player_id INTEGER REFERENCES players(id),
    guest_ordinal INTEGER CHECK (guest_ordinal > 0),
    payer_player_id INTEGER NOT NULL REFERENCES players(id),
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    paid_on TEXT NOT NULL,
    method TEXT NOT NULL DEFAULT 'otro' CHECK (method IN ('efectivo', 'bizum', 'otro')),
    bizum_id INTEGER REFERENCES bizums(id),
    CHECK ((beneficiary_player_id IS NULL) != (guest_ordinal IS NULL))
  );
  CREATE UNIQUE INDEX uq_payments_player
    ON payments(game_id, beneficiary_player_id) WHERE beneficiary_player_id IS NOT NULL;
  INSERT INTO players VALUES (1);
  INSERT INTO games VALUES (1);
  INSERT INTO payments VALUES (1, 1, 1, 1, NULL, 1, 400, '2026-10-07', 'bizum', NULL);
`;
const insert = (conn: Database.Database, id: number, method: string) =>
  conn.exec(
    `INSERT INTO payments VALUES (${id}, 1, 1, NULL, 1, 1, 400, '2026-10-08', '${method}', NULL)`
  );

describe('InvitationMethodMigration', () => {
  it('keeps the rows and the unique index, and accepts "invitacion" for 0 cents', () => {
    const conn = new Database(':memory:');
    conn.exec(OLD);
    new InvitationMethodMigration().apply(conn);

    expect(conn.prepare('SELECT id, method FROM payments').all()).toEqual([
      { id: 1, method: 'bizum' },
    ]);
    conn.exec(
      "INSERT INTO payments VALUES (2, 1, 1, NULL, 1, 1, 0, '2026-10-08', 'invitacion', NULL)"
    );
    expect(() =>
      conn.exec(
        "INSERT INTO payments VALUES (3, 1, 1, 1, NULL, 1, 400, '2026-10-08', 'otro', NULL)"
      )
    ).toThrow('UNIQUE');
    expect(() => insert(conn, 4, 'cash')).toThrow('CHECK constraint failed');
  });

  it('does nothing the second time', () => {
    const conn = new Database(':memory:');
    conn.exec(OLD);
    const step = new InvitationMethodMigration();
    step.apply(conn);
    expect(() => step.apply(conn)).not.toThrow();
    expect(conn.prepare('SELECT count(*) AS n FROM payments').get()).toEqual({
      n: 1,
    });
  });
});
