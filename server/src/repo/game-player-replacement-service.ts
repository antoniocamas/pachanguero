import type Database from 'better-sqlite3';
import type { CandidateLineParser } from '../domain/candidate-line-parser.js';
import { NameMatcher } from '../domain/name-matcher.js';
import type { AliasRepository } from './alias-repository.js';
import type {
  CandidateLine,
  CandidateLineRepository,
} from './candidate-line-repository.js';
import type { GuestCandidateRepository } from './guest-candidate-repository.js';
import type { BizumReevaluationEffect } from './bizum-reevaluation-effect.js';
import type { DebtRepository } from './debt-repository.js';
import type { GameRepository } from './game-repository.js';
import type { GuestRoleService } from './guest-role-service.js';
import type { PaymentRepository } from './payment-repository.js';
import type { PlayerRegistrar } from './player-registrar.js';
import type { PlayerRepository } from './player-repository.js';
import type { ShareSettler } from './share-settler.js';
import type { StandingsService } from './standings-service.js';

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
 * Who takes the place: a player already known, or a new guest to register, brought by `hostId`
 * (the usual case: the real player is somebody's guest, not in the database yet).
 */
export type Replacement =
  { playerId: number } | { name: string; hostId: number };

/**
 * Corrects a player who was wrongly identified in one game: everything the game recorded for one
 * player (sign-up, list, convocatoria, points, debts) becomes another's, in any state. Payments
 * that name the replaced player are undone first (they become debts again, a Bizum goes back to
 * waiting): they were made, or matched, against the wrong person. Other games, and both players,
 * stay as they are.
 * Refused, with nothing changed, when the replacement is already anywhere in the game, or is not
 * enrolled in the game's season (their seniority is the organiser's to say, never guessed).
 * A new guest is registered with their host, is never enrolled, takes the place of the line that
 * named the replaced player (now written `Name (Host)`) and becomes the host's guest in the game.
 * The replacement's share is then held by who brings them (the host, for a guest), and the
 * waiting Bizums of the season are judged again, so the host's Bizum can pay it.
 */
export class GamePlayerReplacementService {
  constructor(
    private readonly games: GameRepository,
    private readonly players: PlayerRepository,
    private readonly aliases: AliasRepository,
    private readonly lines: CandidateLineRepository,
    private readonly parser: CandidateLineParser,
    private readonly registrar: PlayerRegistrar,
    private readonly guestRoles: GuestRoleService,
    private readonly guestRows: GuestCandidateRepository,
    private readonly payments: PaymentRepository,
    private readonly settler: ShareSettler,
    private readonly standings: StandingsService,
    private readonly debts: DebtRepository,
    private readonly bizums: BizumReevaluationEffect,
    private readonly conn: Database.Database
  ) {}

  replace(gameId: number, fromId: number, replacement: Replacement): void {
    const game = this.games.get(gameId);
    if (!game) throw new Error(`Unknown game: ${gameId}`);
    const from = this.players.nameOf(fromId);
    if (!from) throw new Error(`Unknown player: ${fromId}`);
    if (!this.mentions(gameId, fromId))
      throw new Error(`${from} no aparece en este partido`);
    if ('name' in replacement) {
      this.checkNewGuest(gameId, fromId, replacement);
    } else {
      this.checkKnown(game.season_id, gameId, fromId, replacement.playerId);
    }

    try {
      this.conn.transaction(() => {
        const toId = this.target(replacement);
        this.undoPayments(gameId, fromId);
        const lines = this.relinked(gameId, fromId, toId, replacement);
        const ids = { game: gameId, from: fromId, to: toId };
        for (const [table, column, scope] of GAME_REFERENCES) {
          this.conn
            .prepare(
              `UPDATE ${table} SET ${column} = @to WHERE ${scope} AND ${column} = @from`
            )
            .run(ids);
        }
        this.refreshPoints(game.season_id, gameId, toId);
        if (lines) this.lines.replaceAll(gameId, lines);
        if ('name' in replacement)
          this.placeGuest(gameId, toId, replacement.hostId, lines);
        this.recordRole(game.season_id, gameId, toId);
        this.rehold(gameId, toId);
        this.bizums.apply(game);
      })();
    } catch (e) {
      if ((e as { code?: string }).code?.startsWith('SQLITE_CONSTRAINT')) {
        const to =
          'name' in replacement
            ? replacement.name.trim()
            : this.players.nameOf(replacement.playerId);
        throw new Error(
          `No se puede cambiar ${from} por ${to}: chocan en este partido`,
          { cause: e }
        );
      }
      throw e;
    }
  }

  private checkKnown(
    seasonId: number,
    gameId: number,
    fromId: number,
    toId: number
  ): void {
    if (fromId === toId) throw new Error('Elige dos jugadores distintos');
    const to = this.players.nameOf(toId);
    if (!to) throw new Error(`Unknown player: ${toId}`);
    if (this.mentions(gameId, toId))
      throw new Error(`${to} ya aparece en este partido`);
    if (!this.players.hasAppeared(seasonId, toId))
      throw new Error(
        `${to} no está en la temporada de este partido: añádelo a la temporada antes (con su antigüedad)`
      );
  }

  /** A new guest needs a name nobody has, and a host who is not the player they replace. */
  private checkNewGuest(
    gameId: number,
    fromId: number,
    guest: { name: string; hostId: number }
  ): void {
    if (!guest.name.trim()) throw new Error('Escribe el nombre del invitado');
    const host = this.players.nameOf(guest.hostId);
    if (!host) throw new Error(`Unknown player: ${guest.hostId}`);
    if (guest.hostId === fromId)
      throw new Error('Quien trae al invitado no puede ser a quien sustituye');
    const hosting = this.conn
      .prepare(
        `SELECT 1 FROM guest_candidates WHERE game_id = @game AND host_player_id = @from
         UNION SELECT 1 FROM candidate_lines WHERE game_id = @game AND host_player_id = @from`
      )
      .get({ game: gameId, from: fromId });
    if (hosting)
      throw new Error(
        'Ese jugador trae invitados en este partido: no puede ser un invitado'
      );
  }

  /** The player who takes the place, registered now when new. */
  private target(replacement: Replacement): number {
    if (!('name' in replacement)) return replacement.playerId;
    const result = this.registrar.register(
      replacement.name,
      replacement.hostId
    );
    if (result.outcome === 'collision')
      throw new Error(
        `Ya hay un jugador llamado ${replacement.name.trim()}: elígelo de la lista`
      );
    return result.player.id;
  }

  /**
   * A payment recorded for the wrong player says nothing about the right one (a Bizum from
   * somebody who was not on the list is how the mistake shows), so every payment of the game that
   * names the replaced player, as holder, beneficiary or payer, is put back as the debt it settled
   * (a Bizum goes back to waiting). The debts then pass to the replacement like the rest.
   */
  private undoPayments(gameId: number, playerId: number): void {
    for (const payment of this.payments.list(gameId)) {
      if (
        payment.holder_player_id === playerId ||
        payment.payer_player_id === playerId ||
        payment.beneficiary_player_id === playerId
      )
        this.settler.unsettle(payment);
    }
  }

  /**
   * A convocatoria keeps the points each entry had when it was created: the replacement shows
   * their own (none for a guest or anyone not yet in the table), not the replaced player's.
   */
  private refreshPoints(
    seasonId: number,
    gameId: number,
    playerId: number
  ): void {
    const points =
      this.standings
        .standings(seasonId, gameId)
        .find(s => s.playerId === playerId)?.points ?? 0;
    this.conn
      .prepare(
        `UPDATE convocatoria_entries SET points = @points
          WHERE player_id = @player AND ${OF_ITS_CONVOCATORIA}`
      )
      .run({ points, player: playerId, game: gameId });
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
    toId: number,
    replacement: Replacement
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
        changed = true;
        if ('name' in replacement) {
          const host = this.players.nameOf(replacement.hostId);
          return {
            text: `${this.players.nameOf(toId)} (${host})`,
            links: { name: toId, host: replacement.hostId },
            introduced: true as const,
          };
        }
        links.name = toId;
      }
      if (parsed.kind !== 'plain' && resolves(parsed.hostName, links.host)) {
        links.host = toId;
        changed = true;
      }
      return { ...line, links };
    });
    return changed ? lines : null;
  }

  /**
   * A new guest is the host's guest in this game: at the place of the line that named the
   * replaced player, or after the last guest when the list was never saved.
   */
  private placeGuest(
    gameId: number,
    guestId: number,
    hostId: number,
    lines: CandidateLine[] | null
  ): void {
    const rows = this.guestRows.list(gameId);
    if (rows.some(r => r.player_id === guestId)) return;
    const line = lines?.findIndex(l => l.links?.name === guestId) ?? -1;
    const taken = new Set(rows.map(r => r.position));
    let position = line >= 0 ? line + 1 : Math.max(0, ...taken) + 1;
    while (taken.has(position)) position++;
    this.guestRows.put(gameId, {
      position,
      player_id: guestId,
      host_player_id: hostId,
    });
  }

  /**
   * Who answers for the replacement's share is who brings them in this game (themselves when
   * nobody does), not who answered for the replaced player: a guest's share is the host's, so a
   * waiting Bizum of the host can pay it.
   */
  private rehold(gameId: number, playerId: number): void {
    const holder =
      this.guestRows.list(gameId).find(g => g.player_id === playerId)
        ?.host_player_id ?? playerId;
    for (const debt of this.debts.list(gameId))
      if (
        debt.beneficiary_player_id === playerId &&
        debt.holder_player_id !== holder
      )
        this.debts.setHolder(debt.id, holder);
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
