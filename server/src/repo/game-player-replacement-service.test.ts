import type Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import { CandidateLineParser } from '../domain/candidate-line-parser.js';
import { NameStripper } from '../domain/name-stripper.js';
import { CandidateLineRepository } from './candidate-line-repository.js';
import { GamePlayerReplacementService } from './game-player-replacement-service.js';
import { GameFlow } from './game-flow-test-support.js';
import { GuestRoleService } from './guest-role-service.js';
import { PlayerHostRepository } from './player-host-repository.js';
import { SeasonRoleRepository } from './season-role-repository.js';

/**
 * The oracle, written independently of the service: every column of a game's rows that names a
 * player, and the clause that says the row is of one game.
 */
const OF_GAME = 'game_id = @game';
const OF_CONVOCATORIA =
  'convocatoria_id IN (SELECT id FROM convocatorias WHERE game_id = @game)';
const NAMING_PLAYERS: ReadonlyArray<[string, string, string]> = [
  ['participations', 'player_id', OF_GAME],
  ['guest_candidates', 'player_id', OF_GAME],
  ['guest_candidates', 'host_player_id', OF_GAME],
  ['candidate_lines', 'name_player_id', OF_GAME],
  ['candidate_lines', 'host_player_id', OF_GAME],
  ['exclusions', 'player_id', OF_GAME],
  ['convocatoria_entries', 'player_id', OF_CONVOCATORIA],
  ['convocatoria_entries', 'guest_host_player_id', OF_CONVOCATORIA],
  ['share_debts', 'holder_player_id', OF_GAME],
  ['share_debts', 'beneficiary_player_id', OF_GAME],
  ['payments', 'holder_player_id', OF_GAME],
  ['payments', 'beneficiary_player_id', OF_GAME],
  ['payments', 'payer_player_id', OF_GAME],
];

describe('GamePlayerReplacementService', () => {
  let flow: GameFlow;
  let conn: Database.Database;
  let gameId: number;
  let otherGameId: number;
  let lines: CandidateLineRepository;
  let roles: SeasonRoleRepository;
  let hosts: PlayerHostRepository;
  let service: GamePlayerReplacementService;
  let ana: number;
  let bea: number;
  let miguel: number;
  let miguelD: number;
  let marta: number;

  const enrol = (name: string, game = gameId) => {
    const id = flow.players.add(flow.seasonId, name, 1).id;
    flow.participations.set(game, id, { signed_up: true });
    return id;
  };

  /** How many times each player column of the game names this player. */
  const mentions = (game: number, id: number) =>
    Object.fromEntries(
      NAMING_PLAYERS.map(([table, column, scope]) => [
        `${table}.${column}`,
        (
          conn
            .prepare(
              `SELECT COUNT(*) AS n FROM ${table} WHERE ${scope} AND ${column} = @id`
            )
            .get({ game, id }) as { n: number }
        ).n,
      ])
    );
  const total = (game: number, id: number) =>
    Object.values(mentions(game, id)).reduce((a, b) => a + b, 0);

  /** Everything a game holds, as plain data, to compare before and after. */
  const dump = (game: number) =>
    JSON.stringify({
      participations: flow.participations.list(game),
      guests: flow.guests.list(game),
      lines: lines.list(game),
      exclusions: flow.exclusionRows(game),
      convocatoria: flow.convocatorias.find(game),
      debts: flow.debts.list(game),
      payments: flow.payments.list(game),
    });

  const everything = () =>
    JSON.stringify([
      dump(gameId),
      dump(otherGameId),
      flow.players.listAll(),
      flow.aliases.listAll(),
      conn.prepare('SELECT * FROM season_players ORDER BY 1, 2').all(),
      conn.prepare('SELECT * FROM season_roles ORDER BY 1, 2').all(),
      conn.prepare('SELECT * FROM player_hosts ORDER BY 1, 2').all(),
    ]);

  beforeEach(() => {
    flow = new GameFlow();
    conn = flow.conn;
    gameId = flow.games.create(flow.seasonId, '2026-10-07').id;
    otherGameId = flow.games.create(flow.seasonId, '2026-10-14').id;
    lines = new CandidateLineRepository(conn);
    roles = new SeasonRoleRepository(conn);
    hosts = new PlayerHostRepository(conn);
    service = new GamePlayerReplacementService(
      flow.games,
      flow.players,
      flow.aliases,
      lines,
      new CandidateLineParser(new NameStripper()),
      new GuestRoleService(roles, hosts, flow.players),
      conn
    );
    ana = enrol('Ana');
    bea = enrol('Bea');
    miguel = enrol('Miguel');
    // Enrolled in the season, in no game yet.
    miguelD = flow.players.add(flow.seasonId, 'Miguel de Ana', 1).id;
    marta = flow.players.add(flow.seasonId, 'Marta', 1).id;
    flow.participations.set(otherGameId, miguel, { signed_up: true });
  });

  /**
   * A game with everything in it: fijos, a named guest and a plus-one of Ana's, a saved list,
   * enough people to leave some out, and payments of every kind.
   */
  const richGame = (state: 'open' | 'confirmed' | 'played') => {
    conn
      .prepare('UPDATE season_players SET seasons = 9 WHERE player_id = ?')
      .run(miguel);
    for (let i = 1; i <= 9; i++) enrol(`F${String(i).padStart(2, '0')}`);
    flow.participations.set(gameId, marta, { signed_up: true });
    roles.set(flow.seasonId, marta, 'invitado');
    flow.guests.replaceAll(gameId, [
      { position: 17, player_id: marta, host_player_id: ana },
      { position: 18, player_id: null, host_player_id: ana },
    ]);
    lines.replaceAll(gameId, [
      { text: 'Ana' },
      { text: 'Miguel', links: { name: miguel } },
      { text: 'Marta (Ana)', introduced: true },
      { text: 'Ana +1' },
    ]);
    if (state !== 'open') flow.confirmed(gameId);
    if (state === 'played') {
      flow.play(gameId);
      flow.paymentService.pay(gameId, {
        method: 'efectivo',
        shares: [{ playerId: miguel }],
        payerPlayerId: miguel,
        paidOn: '2026-10-08',
      });
      flow.paymentService.invite(
        gameId,
        { hostPlayerId: ana, ordinal: 1 },
        ana
      );
      flow.paymentService.pay(gameId, {
        method: 'otro',
        shares: [{ playerId: marta }],
        payerPlayerId: ana,
        paidOn: '2026-10-09',
      });
    }
  };

  describe('what moves', () => {
    it.each(['open', 'confirmed', 'played'] as const)(
      'moves every mention of the player in a %s game, and none is left behind',
      state => {
        richGame(state);
        const before = mentions(gameId, miguel);
        expect(total(gameId, miguel)).toBeGreaterThan(1);

        service.replace(gameId, miguel, miguelD);

        expect(total(gameId, miguel)).toBe(0);
        expect(mentions(gameId, miguelD)).toEqual(before);
      }
    );

    it('moves the host of a named guest and of a plus-one, with the debts they answer for', () => {
      richGame('played');
      // The saved lines only gain a link: they named Ana by text.
      const withoutLines = (m: Record<string, number>) =>
        Object.fromEntries(
          Object.entries(m).filter(([k]) => !k.startsWith('candidate_lines'))
        );
      const before = withoutLines(mentions(gameId, ana));
      expect(before['guest_candidates.host_player_id']).toBe(2);

      const carla = flow.players.add(flow.seasonId, 'Carla', 1).id;
      service.replace(gameId, ana, carla);

      expect(total(gameId, ana)).toBe(0);
      expect(withoutLines(mentions(gameId, carla))).toEqual(before);
      expect(
        flow.guests.list(gameId).map(g => [g.player_id, g.host_player_id])
      ).toEqual([
        [marta, carla],
        [null, carla],
      ]);
      expect(flow.debts.totalsByHolder(flow.seasonId).get(ana)).toBeUndefined();
    });

    it('keeps the amount, date, method, Bizum link and invitation of every payment', () => {
      richGame('played');
      conn
        .prepare(
          `INSERT INTO bizums (id, account, reference, direction, booked_on, amount_cents,
                               currency, kept_at)
           VALUES (1, 'a', 'r', 'incoming', '2026-10-08', 400, 'EUR', '2026-10-08T10:00:00Z')`
        )
        .run();
      conn
        .prepare(
          'UPDATE payments SET bizum_id = 1 WHERE beneficiary_player_id = ?'
        )
        .run(miguel);
      const strip = () =>
        flow.payments
          .list(gameId)
          .map(p => [p.amount_cents, p.paid_on, p.method, p.bizum_id]);
      const before = strip();

      service.replace(gameId, miguel, miguelD);

      expect(strip()).toEqual(before);
      expect(before).toContainEqual([
        0,
        expect.any(String),
        'invitacion',
        null,
      ]);
    });

    it("moves the player's paid game and debt, so the standings follow", () => {
      richGame('played');
      const standing = (id: number) =>
        flow.standings.standings(flow.seasonId).find(s => s.playerId === id)!;
      const was = standing(miguel);
      expect(was.paidGames).toBe(1);

      service.replace(gameId, miguel, miguelD);

      expect(standing(miguelD)).toMatchObject({
        paidGames: 1,
        debtCents: was.debtCents,
      });
      expect(standing(miguel)).toMatchObject({ paidGames: 0, debtCents: 0 });
    });

    it('moves a left-out player exclusion, with its kind, and the point it gives', () => {
      for (let i = 1; i <= 14; i++) enrol(`F${i}`);
      flow.played(gameId);
      const [left] = flow.exclusionRows(gameId);
      expect(left).toBeDefined();
      const to = flow.players.add(flow.seasonId, 'Sustituto', 1).id;
      const standing = (id: number) =>
        flow.standings.standings(flow.seasonId).find(s => s.playerId === id)!;
      const points = standing(left.player_id).points;

      service.replace(gameId, left.player_id, to);

      expect(flow.exclusionRows(gameId)).toContainEqual({
        player_id: to,
        kind: left.kind,
      });
      expect(flow.exclusionRows(gameId).map(e => e.player_id)).not.toContain(
        left.player_id
      );
      expect(standing(to).points).toBe(points);
    });

    it('keeps the convocatoria entry as it was: position, points, outcome and playing', () => {
      richGame('confirmed');
      const entry = (id: number) =>
        flow.convocatorias.find(gameId)!.entries.find(e => e.player_id === id)!;
      const { player_id, name, ...rest } = entry(miguel);
      expect(name).toBe('Miguel');
      expect(player_id).toBe(miguel);

      service.replace(gameId, miguel, miguelD);

      expect(entry(miguelD)).toEqual({
        ...rest,
        player_id: miguelD,
        name: 'Miguel de Ana',
      });
    });

    it('moves a cancelled game too', () => {
      richGame('confirmed');
      flow.lifecycle.perform(gameId, 'cancel');
      service.replace(gameId, miguel, miguelD);
      expect(total(gameId, miguel)).toBe(0);
    });
  });

  describe('what must not move', () => {
    it('leaves every other game, both players and the season data as they were', () => {
      richGame('played');
      flow.participations.set(otherGameId, ana, { signed_up: true });
      const otherBefore = dump(otherGameId);
      const rolesBefore = JSON.stringify(
        conn
          .prepare('SELECT * FROM season_roles WHERE player_id = ?')
          .all(miguel)
      );
      const aliasesBefore = JSON.stringify(flow.aliases.listAll());
      const playersBefore = JSON.stringify(flow.players.listAll());

      service.replace(gameId, miguel, miguelD);

      expect(dump(otherGameId)).toBe(otherBefore);
      expect(
        JSON.stringify(
          conn
            .prepare('SELECT * FROM season_roles WHERE player_id = ?')
            .all(miguel)
        )
      ).toBe(rolesBefore);
      expect(JSON.stringify(flow.aliases.listAll())).toBe(aliasesBefore);
      expect(JSON.stringify(flow.players.listAll())).toBe(playersBefore);
    });

    it('leaves the debts of the others where they were', () => {
      richGame('played');
      const others = () =>
        JSON.stringify(
          flow.debts
            .list(gameId)
            .filter(d => d.beneficiary_player_id !== miguel)
        );
      const before = others();
      service.replace(gameId, miguel, miguelD);
      expect(others()).toBe(before);
    });

    it('does not change the replacement season seniority', () => {
      conn
        .prepare('UPDATE season_players SET seasons = 5 WHERE player_id = ?')
        .run(miguelD);
      richGame('played');
      service.replace(gameId, miguel, miguelD);
      expect(
        conn
          .prepare('SELECT seasons FROM season_players WHERE player_id = ?')
          .get(miguelD)
      ).toEqual({ seasons: 5 });
    });
  });

  describe('what is refused, with nothing changed', () => {
    const refused = (from: () => number, to: () => number, message: string) => {
      const before = everything();
      expect(() => service.replace(gameId, from(), to())).toThrow(message);
      expect(everything()).toBe(before);
    };

    beforeEach(() => richGame('played'));

    it('an unknown game, or an unknown player on either side', () => {
      const before = everything();
      expect(() => service.replace(999, miguel, miguelD)).toThrow(
        'Unknown game'
      );
      expect(() => service.replace(gameId, 999, miguelD)).toThrow(
        'Unknown player'
      );
      expect(() => service.replace(gameId, miguel, 999)).toThrow(
        'Unknown player'
      );
      expect(everything()).toBe(before);
    });

    it('the same player on both sides', () => {
      refused(
        () => miguel,
        () => miguel,
        'distintos'
      );
    });

    it('a player who is not in the game', () => {
      refused(
        () => miguelD,
        () => marta,
        'no aparece en este partido'
      );
    });

    it('a replacement who signed up in the game', () => {
      refused(
        () => miguel,
        () => bea,
        'Bea ya aparece en este partido'
      );
    });

    it('a replacement who is the guest or host of the game', () => {
      refused(
        () => miguel,
        () => marta,
        'Marta ya aparece'
      );
      refused(
        () => miguel,
        () => ana,
        'Ana ya aparece'
      );
    });

    it.each([
      [
        'only as a left-out player',
        "INSERT INTO exclusions (game_id, player_id, kind) VALUES (@g, @p, 'points')",
      ],
      [
        'only as the guest of a host',
        'INSERT INTO guest_candidates (game_id, position, player_id, host_player_id) VALUES (@g, 30, @p, @ana)',
      ],
      [
        'only as a debt',
        'INSERT INTO share_debts (game_id, holder_player_id, beneficiary_player_id, amount_cents) VALUES (@g, @p, @p, 400)',
      ],
      [
        'only as the holder of a payment',
        "INSERT INTO payments (game_id, holder_player_id, beneficiary_player_id, payer_player_id, amount_cents, paid_on, method) VALUES (@g, @p, @ana, @ana, 400, '2026-10-09', 'otro')",
      ],
      [
        'only as the link of a saved list line',
        "INSERT INTO candidate_lines (game_id, position, text, name_player_id) VALUES (@g, 30, 'Alguien', @p)",
      ],
    ])('a replacement who is already in the game %s', (_how, sql) => {
      conn.prepare(sql).run({ g: gameId, p: miguelD, ana });
      refused(
        () => miguel,
        () => miguelD,
        'ya aparece en este partido'
      );
    });

    it('a replacement who is not enrolled in the game season', () => {
      const outsider = conn
        .prepare("INSERT INTO players (name) VALUES ('Fuera')")
        .run().lastInsertRowid as number;
      refused(
        () => miguel,
        () => outsider,
        'no está en la temporada'
      );
    });

    it('a second go: the player is no longer in the game', () => {
      service.replace(gameId, miguel, miguelD);
      refused(
        () => miguel,
        () => miguelD,
        'no aparece en este partido'
      );
    });

    it('swapping two players in one step: the other is already there', () => {
      refused(
        () => miguel,
        () => bea,
        'ya aparece'
      );
    });
  });

  describe('what a clash rolls back', () => {
    it('a database constraint half way leaves the game untouched', () => {
      richGame('played');
      // Forced: a trigger refuses the very last column the service updates.
      conn.exec(`
        CREATE TRIGGER refuse_last BEFORE UPDATE OF payer_player_id ON payments
        BEGIN SELECT RAISE(ABORT, 'forced'); END;`);
      const before = everything();
      expect(() => service.replace(gameId, miguel, miguelD)).toThrow(
        'No se puede cambiar Miguel por Miguel de Ana'
      );
      expect(everything()).toBe(before);
      conn.exec('DROP TRIGGER refuse_last');
    });

    it('a replacement who holds a plus-one of their own would clash with the host plus-ones: refused up front', () => {
      richGame('played');
      const carla = flow.players.add(flow.seasonId, 'Carla', 1).id;
      conn
        .prepare(
          `INSERT INTO share_debts (game_id, holder_player_id, guest_ordinal, amount_cents)
           VALUES (?, ?, 1, 400)`
        )
        .run(gameId, carla);
      const before = everything();
      expect(() => service.replace(gameId, ana, carla)).toThrow('ya aparece');
      expect(everything()).toBe(before);
    });
  });

  describe('afterwards, the game keeps working', () => {
    it('can be reopened and played again without billing or paying anything twice', () => {
      richGame('played');
      service.replace(gameId, miguel, miguelD);
      const debts = flow.debts.list(gameId).length;
      const payments = flow.payments.list(gameId).length;

      flow.reopen(gameId);
      flow.play(gameId);

      expect(flow.debts.list(gameId)).toHaveLength(debts);
      expect(flow.payments.list(gameId)).toHaveLength(payments);
      expect(total(gameId, miguel)).toBe(0);
      expect(
        flow.participations.list(gameId).find(p => p.player_id === miguelD)
      ).toMatchObject({ played: 1, paid_cents: 400 });
    });

    it('lets the replacement pay what they owe, and undo that', () => {
      richGame('played');
      const owing = flow.debts.list(gameId)[0].beneficiary_player_id!;
      const other = flow.players.add(flow.seasonId, 'Otro', 1).id;
      service.replace(gameId, owing, other);

      const [payment] = flow.paymentService.pay(gameId, {
        method: 'efectivo',
        shares: [{ playerId: other }],
        payerPlayerId: other,
      });
      expect(
        flow.participations.list(gameId).find(p => p.player_id === other)
      ).toMatchObject({ paid_cents: 400 });

      flow.paymentService.undo(gameId, payment.id);
      expect(
        flow.participations.list(gameId).find(p => p.player_id === other)
      ).toMatchObject({ paid_cents: 0 });
      expect(
        flow.debts.list(gameId).map(d => d.beneficiary_player_id)
      ).toContain(other);
    });

    it('can undo a payment that moved, back to a debt of the replacement', () => {
      richGame('played');
      service.replace(gameId, miguel, miguelD);
      const moved = flow.payments
        .list(gameId)
        .find(p => p.beneficiary_player_id === miguelD)!;
      flow.paymentService.undo(gameId, moved.id);
      expect(
        flow.debts.list(gameId).find(d => d.beneficiary_player_id === miguelD)
      ).toMatchObject({ holder_player_id: miguelD, amount_cents: 400 });
    });

    it('can be confirmed again after the convocatoria was replaced in an unplayed game', () => {
      richGame('open');
      service.replace(gameId, miguel, miguelD);
      flow.confirmed(gameId);
      flow.play(gameId);
      expect(total(gameId, miguel)).toBe(0);
      expect(
        flow.participations.list(gameId).find(p => p.player_id === miguelD)
      ).toMatchObject({ played: expect.any(Number) });
    });

    it('can be replaced again, one after the other', () => {
      richGame('played');
      const third = flow.players.add(flow.seasonId, 'Tercero', 1).id;
      service.replace(gameId, miguel, miguelD);
      service.replace(gameId, miguelD, third);
      expect(total(gameId, miguel)).toBe(0);
      expect(total(gameId, miguelD)).toBe(0);
      expect(total(gameId, third)).toBeGreaterThan(1);
    });
  });

  describe('the saved list', () => {
    const relink = (saved: Parameters<typeof lines.replaceAll>[1]) => {
      lines.replaceAll(gameId, saved);
      service.replace(gameId, miguel, miguelD);
      return lines.list(gameId);
    };

    it('links a line that named the player, and one that named them as host', () => {
      expect(
        relink([
          { text: 'Ana' },
          { text: 'Miguel (Ana)' },
          { text: 'Beto (Miguel)' },
        ])
      ).toEqual([
        { text: 'Ana' },
        { text: 'Miguel (Ana)', links: { name: miguelD } },
        { text: 'Beto (Miguel)', links: { host: miguelD } },
      ]);
    });

    it('finds the player through an alias, and through a link that already pointed at them', () => {
      flow.aliases.add(miguel, 'Migue');
      expect(
        relink([
          { text: 'Migue' },
          { text: 'Otro nombre', links: { name: miguel } },
        ])
      ).toEqual([
        { text: 'Migue', links: { name: miguelD } },
        { text: 'Otro nombre', links: { name: miguelD } },
      ]);
    });

    it('leaves alone a line linked to somebody else, even when its text says Miguel', () => {
      expect(
        relink([{ text: 'Miguel', links: { name: bea } }, { text: 'Bea' }])
      ).toEqual([{ text: 'Miguel', links: { name: bea } }, { text: 'Bea' }]);
    });

    it('keeps the order, the text, the introduced mark and the plus-ones', () => {
      expect(
        relink([
          { text: 'Ana +1' },
          { text: 'Miguel (Ana)', introduced: true },
          { text: 'Miguel +1' },
        ])
      ).toEqual([
        { text: 'Ana +1' },
        { text: 'Miguel (Ana)', introduced: true, links: { name: miguelD } },
        { text: 'Miguel +1', links: { host: miguelD } },
      ]);
    });

    it('does not touch the list when no line names the player', () => {
      expect(relink([{ text: 'Ana' }, { text: 'Bea' }])).toEqual([
        { text: 'Ana' },
        { text: 'Bea' },
      ]);
    });

    it("does not touch another game's list", () => {
      lines.replaceAll(otherGameId, [{ text: 'Miguel' }]);
      lines.replaceAll(gameId, [{ text: 'Miguel' }]);
      service.replace(gameId, miguel, miguelD);
      expect(lines.list(otherGameId)).toEqual([{ text: 'Miguel' }]);
    });
  });

  describe('roles and usual hosts', () => {
    beforeEach(() => {
      flow.guests.replaceAll(gameId, [
        { position: 3, player_id: miguel, host_player_id: ana },
      ]);
    });

    it('gives a new guest the invitado role and their host, once', () => {
      service.replace(gameId, miguel, miguelD);
      expect(roles.get(flow.seasonId, miguelD)).toBe('invitado');
      expect(hosts.list(miguelD)).toEqual([ana]);
    });

    it('keeps the role the replacement already had, and does not repeat a host', () => {
      roles.set(flow.seasonId, miguelD, 'fijo');
      hosts.add(miguelD, ana);
      service.replace(gameId, miguel, miguelD);
      expect(roles.get(flow.seasonId, miguelD)).toBe('fijo');
      expect(hosts.list(miguelD)).toEqual([ana]);
    });

    it('gives a regular the fijo role and no host', () => {
      flow.guests.replaceAll(gameId, []);
      service.replace(gameId, miguel, miguelD);
      expect(roles.get(flow.seasonId, miguelD)).toBe('fijo');
      expect(hosts.list(miguelD)).toEqual([]);
    });

    it('leaves the replaced player role and hosts alone', () => {
      roles.set(flow.seasonId, miguel, 'fijo');
      hosts.add(miguel, bea);
      service.replace(gameId, miguel, miguelD);
      expect(roles.get(flow.seasonId, miguel)).toBe('fijo');
      expect(hosts.list(miguel)).toEqual([bea]);
    });
  });

  describe('the schema', () => {
    it('is covered: every player column of a table of games is one the service moves', () => {
      const tables = conn
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as { name: string }[];
      const found: string[] = [];
      for (const { name } of tables) {
        const columns = conn.prepare(`PRAGMA table_info(${name})`).all() as {
          name: string;
        }[];
        const ofGames = columns.some(
          c => c.name === 'game_id' || c.name === 'convocatoria_id'
        );
        if (!ofGames) continue;
        const keys = conn.prepare(`PRAGMA foreign_key_list(${name})`).all() as {
          table: string;
          from: string;
        }[];
        for (const k of keys)
          if (k.table === 'players') found.push(`${name}.${k.from}`);
      }
      expect(found.sort()).toEqual(
        NAMING_PLAYERS.map(([t, c]) => `${t}.${c}`).sort()
      );
    });
  });
});
