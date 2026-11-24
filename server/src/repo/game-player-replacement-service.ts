import type Database from 'better-sqlite3';
import type { CandidateLineParser } from '../domain/candidate-line-parser.js';
import { NameMatcher } from '../domain/name-matcher.js';
import type { AliasRepository } from './alias-repository.js';
import type {
  CandidateLine,
  CandidateLineRepository,
} from './candidate-line-repository.js';
import type { GameRepository } from './game-repository.js';
import type { GuestRoleService } from './guest-role-service.js';
import type { PlayerRepository } from './player-repository.js';

const OF_THE_GAME = 'game_id = @game';
const OF_ITS_CONVOCATORIA =
  'convocatoria_id IN (SELECT id FROM convocatorias WHERE game_id = @game)';

/** Every column of a game's rows that names a player, and how a row says it belongs to the game. */
const GAME_REFERENCES: readonly [
  table: string,
  column: string,
  scope: string,
][] = [
  ['participations', 'player_id', OF_THE_GAME],
  ['guest_candidates', 'player_id', OF_THE_GAME],
  ['guest_candidates', 'host_player_id', OF_THE_GAME],
  ['candidate_lines', 'name_player_id', OF_THE_GAME],
  ['candidate_lines', 'host_player_id', OF_THE_GAME],
  ['exclusions', 'player_id', OF_THE_GAME],
  ['convocatoria_entries', 'player_id', OF_ITS_CONVOCATORIA],
  ['convocatoria_entries', 'guest_host_player_id', OF_ITS_CONVOCATORIA],
  ['share_debts', 'holder_player_id', OF_THE_GAME],
  ['share_debts', 'beneficiary_player_id', OF_THE_GAME],
  ['payments', 'holder_player_id', OF_THE_GAME],
  ['payments', 'beneficiary_player_id', OF_THE_GAME],
  ['payments', 'payer_player_id', OF_THE_GAME],
];

/**
 * Corrects a player who was wrongly identified in one game: everything the game recorded for one
 * player (sign-up, list, convocatoria, points, debts, payments) becomes another's, in any state
 * and without touching payments' dates or amounts. Other games, and both players, stay as they are.
 * Refused, with nothing changed, when the replacement is already anywhere in the game, or is not
 * enrolled in the game's season (their seniority is the organiser's to say, never guessed).
 */
export class GamePlayerReplacementService {
  constructor(
    private readonly games: GameRepository,
    private readonly players: PlayerRepository,
    private readonly aliases: AliasRepository,
    private readonly lines: CandidateLineRepository,
    private readonly parser: CandidateLineParser,
    private readonly guestRoles: GuestRoleService,
    private readonly conn: Database.Database
  ) {}

  replace(gameId: number, fromId: number, toId: number): void {
    const game = this.games.get(gameId);
    if (!game) throw new Error(`Unknown game: ${gameId}`);
    if (fromId === toId) throw new Error('Elige dos jugadores distintos');
    const from = this.players.nameOf(fromId);
    const to = this.players.nameOf(toId);
    if (!from) throw new Error(`Unknown player: ${fromId}`);
    if (!to) throw new Error(`Unknown player: ${toId}`);
    if (!this.mentions(gameId, fromId))
      throw new Error(`${from} no aparece en este partido`);
    if (this.mentions(gameId, toId))
      throw new Error(`${to} ya aparece en este partido`);
    if (!this.players.hasAppeared(game.season_id, toId))
      throw new Error(
        `${to} no está en la temporada de este partido: añádelo a la temporada antes (con su antigüedad)`
      );

    try {
      this.conn.transaction(() => {
        const lines = this.relinked(gameId, fromId, toId);
        const ids = { game: gameId, from: fromId, to: toId };
        for (const [table, column, scope] of GAME_REFERENCES) {
          this.conn
            .prepare(
              `UPDATE ${table} SET ${column} = @to WHERE ${scope} AND ${column} = @from`
            )
            .run(ids);
        }
        if (lines) this.lines.replaceAll(gameId, lines);
        this.recordRole(game.season_id, gameId, toId);
      })();
    } catch (e) {
      if ((e as { code?: string }).code?.startsWith('SQLITE_CONSTRAINT')) {
        throw new Error(
          `No se puede cambiar ${from} por ${to}: chocan en este partido`,
          { cause: e }
        );
      }
      throw e;
    }
  }

  /** Whether any row of the game names the player, in any role. */
  private mentions(gameId: number, playerId: number): boolean {
    return GAME_REFERENCES.some(
      ([table, column, scope]) =>
        this.conn
          .prepare(
            `SELECT 1 FROM ${table} WHERE ${scope} AND ${column} = @id LIMIT 1`
          )
          .get({ game: gameId, id: playerId }) !== undefined
    );
  }

  /**
   * The saved list, with every line that named the replaced player (by spelling or by the
   * organiser's link) now linked to the replacement, so reading the list again does not bring the
   * old player back. Null when the list needs no change.
   */
  private relinked(
    gameId: number,
    fromId: number,
    toId: number
  ): CandidateLine[] | null {
    const saved = this.lines.list(gameId);
    const matcher = new NameMatcher(
      this.players.listAll(),
      this.aliases.listAll()
    );
    const resolves = (spelled: string, link: number | undefined): boolean => {
      if (link !== undefined) return link === fromId;
      const match = matcher.match(spelled);
      return match.outcome === 'matched' && match.playerId === fromId;
    };
    let changed = false;
    const lines = saved.map((line, i) => {
      const text = this.parser.texts(line.text)[0];
      if (text === undefined) return line;
      const parsed = this.parser.parse(text, i + 1);
      const links = { ...line.links };
      if (parsed.kind !== 'plusOne' && resolves(parsed.name, links.name)) {
        links.name = toId;
        changed = true;
      }
      if (parsed.kind !== 'plain' && resolves(parsed.hostName, links.host)) {
        links.host = toId;
        changed = true;
      }
      return { ...line, links };
    });
    return changed ? lines : null;
  }

  /** The replacement gets the role a saved list would give them in the season, and the host. */
  private recordRole(seasonId: number, gameId: number, playerId: number): void {
    const guest = this.conn
      .prepare(
        'SELECT host_player_id AS hostId FROM guest_candidates WHERE game_id = ? AND player_id = ?'
      )
      .get(gameId, playerId) as { hostId: number } | undefined;
    this.guestRoles.recordSaved(seasonId, [
      { playerId, hostId: guest?.hostId ?? null },
    ]);
  }
}
