import type Database from 'better-sqlite3';
import { SeniorityAdvisor } from '../domain/seniority-advisor.js';
import { PlayerLabelSql } from './player-label-sql.js';

export interface PlayerRow {
  id: number;
  name: string;
  seasons: number;
}

/** A player as registered, before any season enrolment. */
export interface RegisteredPlayer {
  id: number;
  name: string;
  introducedBy: number | null;
}

export class PlayerRepository {
  private readonly advisor = new SeniorityAdvisor();
  private readonly label = new PlayerLabelSql();

  constructor(private readonly conn: Database.Database) {}

  /** Every known player, whether or not enrolled in any season. */
  listAll(): { id: number; name: string }[] {
    return this.conn
      .prepare('SELECT id, name FROM players ORDER BY name COLLATE NOCASE')
      .all() as { id: number; name: string }[];
  }

  /** Every name the bank shows for a player, as stored: a player may have several. */
  /**
   * Every known player under the name a view outside a game shows (a guest with a number also
   * says who usually brings them). For display only: matching a pasted name uses `listAll`.
   */
  labelled(): { id: number; name: string }[] {
    return this.conn
      .prepare(
        `SELECT p.id, ${this.label.full('p')} AS name FROM players p
          ORDER BY p.name COLLATE NOCASE`
      )
      .all() as { id: number; name: string }[];
  }

  /** A season's players under the name a view outside a game shows, with their seniority. */
  listLabelled(seasonId: number): PlayerRow[] {
    return this.conn
      .prepare(
        `SELECT p.id, ${this.label.full('p')} AS name, sp.seasons
           FROM season_players sp JOIN players p ON p.id = sp.player_id
          WHERE sp.season_id = ?
          ORDER BY p.name COLLATE NOCASE`
      )
      .all(seasonId) as PlayerRow[];
  }

  /** The name a view outside a game shows for one player. */
  labelOf(playerId: number): string | undefined {
    const row = this.conn
      .prepare(
        `SELECT ${this.label.full('p')} AS name FROM players p WHERE p.id = ?`
      )
      .get(playerId) as { name: string } | undefined;
    return row?.name;
  }

  listBizumNames(): { playerId: number; bizumName: string }[] {
    return this.conn
      .prepare(
        `SELECT player_id AS playerId, bizum_name AS bizumName FROM player_bizum_names
          ORDER BY player_id, rowid`
      )
      .all() as { playerId: number; bizumName: string }[];
  }

  /** The names the bank shows this player under, in the order they were paired. */
  bizumNamesOf(playerId: number): string[] {
    return (
      this.conn
        .prepare(
          'SELECT bizum_name FROM player_bizum_names WHERE player_id = ? ORDER BY rowid'
        )
        .all(playerId) as { bizum_name: string }[]
    ).map(row => row.bizum_name);
  }

  /** Pairs one more name the bank shows with a player; a name already paired is left as it is. */
  addBizumName(playerId: number, bizumName: string): void {
    this.conn
      .prepare(
        'INSERT OR IGNORE INTO player_bizum_names (player_id, bizum_name) VALUES (?, ?)'
      )
      .run(playerId, bizumName);
  }

  /** Unpairs that name from the player; their other names stay. */
  removeBizumName(playerId: number, bizumName: string): void {
    this.conn
      .prepare(
        'DELETE FROM player_bizum_names WHERE player_id = ? AND bizum_name = ?'
      )
      .run(playerId, bizumName);
  }

  /** Create a player without enrolling them in any season. */
  register(name: string, introducedBy?: number): RegisteredPlayer {
    const trimmed = name.trim();
    const info = this.conn
      .prepare('INSERT INTO players (name, introduced_by) VALUES (?, ?)')
      .run(trimmed, introducedBy ?? null);
    return {
      id: Number(info.lastInsertRowid),
      name: trimmed,
      introducedBy: introducedBy ?? null,
    };
  }

  /** Every player with who introduced them, for editing. */
  listDetailed(): { id: number; name: string; introducedBy: number | null }[] {
    return this.conn
      .prepare(
        `SELECT id, name, introduced_by AS introducedBy FROM players
          ORDER BY name COLLATE NOCASE`
      )
      .all() as { id: number; name: string; introducedBy: number | null }[];
  }

  rename(playerId: number, name: string): void {
    this.conn
      .prepare('UPDATE players SET name = ? WHERE id = ?')
      .run(name, playerId);
  }

  setIntroducedBy(playerId: number, introducedBy: number | null): void {
    this.conn
      .prepare('UPDATE players SET introduced_by = ? WHERE id = ?')
      .run(introducedBy, playerId);
  }

  /**
   * Every player with exactly this name, ignoring case (SQLite folds only ASCII, so the
   * comparison is done here): there can be more than one.
   */
  findByName(name: string): { id: number; name: string }[] {
    const wanted = name.trim().toLocaleLowerCase('es');
    return this.listAll()
      .filter(p => p.name.toLocaleLowerCase('es') === wanted)
      .sort((a, b) => a.id - b.id);
  }

  nameOf(playerId: number): string | undefined {
    const row = this.conn
      .prepare('SELECT name FROM players WHERE id = ?')
      .get(playerId) as { name: string } | undefined;
    return row?.name;
  }

  /** Whether the player already has a row in this season. */
  hasAppeared(seasonId: number, playerId: number): boolean {
    return !!this.conn
      .prepare(
        'SELECT 1 FROM season_players WHERE season_id = ? AND player_id = ?'
      )
      .get(seasonId, playerId);
  }

  /**
   * Seniority to propose for a first appearance: continues from the player's
   * most recent other season (by calendar), or 0 if they have none.
   */
  suggestSeniority(seasonId: number, playerId: number): number {
    const last = this.conn
      .prepare(
        `SELECT sp.seasons
           FROM season_players sp JOIN seasons s ON s.id = sp.season_id
          WHERE sp.player_id = ? AND sp.season_id <> ?
          ORDER BY s.starts_on DESC LIMIT 1`
      )
      .get(playerId, seasonId) as { seasons: number } | undefined;
    return this.advisor.suggest(last?.seasons ?? null);
  }

  list(seasonId: number): PlayerRow[] {
    return this.conn
      .prepare(
        `SELECT p.id, p.name, sp.seasons
           FROM season_players sp JOIN players p ON p.id = sp.player_id
          WHERE sp.season_id = ?
          ORDER BY p.name COLLATE NOCASE`
      )
      .all(seasonId) as PlayerRow[];
  }

  /**
   * Create the player if new, then enrol them in the season. Idempotent: an
   * existing enrolment keeps its seniority.
   */
  add(seasonId: number, name: string, seasons: number): PlayerRow {
    return this.conn.transaction(() => {
      this.conn
        .prepare('INSERT OR IGNORE INTO players (name) VALUES (?)')
        .run(name.trim());
      const { id } = this.conn
        .prepare('SELECT id FROM players WHERE name = ?')
        .get(name.trim()) as {
        id: number;
      };
      this.conn
        .prepare(
          `INSERT INTO season_players (season_id, player_id, seasons) VALUES (?, ?, ?)
           ON CONFLICT (season_id, player_id) DO NOTHING`
        )
        .run(seasonId, id, seasons);
      return this.conn
        .prepare(
          `SELECT p.id, p.name, sp.seasons
             FROM season_players sp JOIN players p ON p.id = sp.player_id
            WHERE sp.season_id = ? AND p.id = ?`
        )
        .get(seasonId, id) as PlayerRow;
    })();
  }

  updateSeasonPlayer(
    seasonId: number,
    playerId: number,
    patch: { seasons?: number }
  ): void {
    if (patch.seasons !== undefined) {
      this.conn
        .prepare(
          'UPDATE season_players SET seasons = ? WHERE season_id = ? AND player_id = ?'
        )
        .run(patch.seasons, seasonId, playerId);
    }
  }
}
