import { beforeEach, describe, expect, it } from 'vitest';
import { TestDatabase } from '../db/test-support.js';
import { PlayerHostRepository } from './player-host-repository.js';
import { SeasonRoleRepository } from './season-role-repository.js';
import { PlayerRepository } from './player-repository.js';

describe('PlayerLabelSql, through PlayerRepository', () => {
  let players: PlayerRepository;
  let hosts: PlayerHostRepository;

  beforeEach(() => {
    const conn = TestDatabase.create();
    players = new PlayerRepository(conn);
    hosts = new PlayerHostRepository(conn);
  });

  const labels = () => new Map(players.labelled().map(p => [p.id, p.name]));

  it('shows a fijo and a named guest as their name', () => {
    const miguel = players.register('Miguel');
    const garcia = players.register('Miguel García');
    hosts.add(garcia.id, miguel.id);
    expect(labels().get(miguel.id)).toBe('Miguel');
    expect(labels().get(garcia.id)).toBe('Miguel García');
  });

  it('adds the first usual host to a numbered guest, and only the first', () => {
    const david = players.register('David');
    const ana = players.register('Ana');
    const guest = players.register('Miguel #2');
    hosts.add(guest.id, david.id);
    hosts.add(guest.id, ana.id);
    expect(labels().get(guest.id)).toBe('Miguel #2 · de David');
    expect(players.labelOf(guest.id)).toBe('Miguel #2 · de David');
  });

  it('leaves a numbered guest with no usual host as the number alone', () => {
    const guest = players.register('Miguel #1');
    expect(labels().get(guest.id)).toBe('Miguel #1');
  });

  it('shows a guest the organiser knows by a plain name with who brings them, from their latest role', () => {
    const conn = TestDatabase.create();
    const repo = new PlayerRepository(conn);
    const usual = new PlayerHostRepository(conn);
    const roles = new SeasonRoleRepository(conn);
    const old = conn
      .prepare(
        "INSERT INTO seasons (name, starts_on, ends_on) VALUES ('1', '2020-09-01', '2021-06-30')"
      )
      .run().lastInsertRowid as number;
    const now = conn
      .prepare(
        "INSERT INTO seasons (name, starts_on, ends_on) VALUES ('2', '2021-09-01', '2022-06-30')"
      )
      .run().lastInsertRowid as number;
    const david = repo.register('David');
    const juan = repo.register('Juan', david.id);
    const carlos = repo.register('Carlos', david.id);
    roles.set(old, juan.id, 'invitado');
    roles.set(old, carlos.id, 'invitado');
    roles.set(now, carlos.id, 'fijo');
    usual.add(juan.id, david.id);
    const label = (id: number) => repo.labelOf(id);
    expect(label(juan.id)).toBe('Juan · de David');
    expect(label(carlos.id)).toBe('Carlos');
    expect(label(david.id)).toBe('David');
  });

  it('falls back to who introduced a guest with no usual host or role', () => {
    const david = players.register('David');
    const freddy = players.register('Freddy', david.id);
    expect(players.labelOf(freddy.id)).toBe('Freddy · de David');
  });
});
