import { describe, expect, it } from 'vitest';
import {
  canReplace,
  canReplaceWithGuest,
  replacementChoices,
} from './replacePlayer';

const ana = { id: 1, name: 'Ana' };
const bea = { id: 2, name: 'Bea' };
const carla = { id: 3, name: 'Carla' };

describe('replacementChoices', () => {
  it('offers everyone known who is not in the game', () => {
    expect(replacementChoices([ana, bea, carla], [ana, bea])).toEqual([carla]);
  });

  it('offers nobody when the whole roster is in the game', () => {
    expect(replacementChoices([ana, bea], [bea, ana])).toEqual([]);
  });

  it('offers everyone when the game has nobody', () => {
    expect(replacementChoices([ana, bea], [])).toEqual([ana, bea]);
  });

  it('keeps the order and the extra fields of the known players', () => {
    const known = [
      { id: 5, name: 'Zoe', seasons: 2 },
      { id: 4, name: 'Yago', seasons: 1 },
    ];
    expect(replacementChoices(known, [ana])).toEqual(known);
  });
});

describe('canReplace', () => {
  it('needs both players chosen', () => {
    expect(canReplace('', 3)).toBe(false);
    expect(canReplace(1, '')).toBe(false);
    expect(canReplace('', '')).toBe(false);
  });

  it('needs two different players', () => {
    expect(canReplace(1, 1)).toBe(false);
  });

  it('accepts two different players', () => {
    expect(canReplace(1, 3)).toBe(true);
  });
});

describe('canReplaceWithGuest', () => {
  it('needs the replaced player, a name and a host', () => {
    expect(canReplaceWithGuest(1, 'Primo', 2)).toBe(true);
    expect(canReplaceWithGuest('', 'Primo', 2)).toBe(false);
    expect(canReplaceWithGuest(1, '  ', 2)).toBe(false);
    expect(canReplaceWithGuest(1, 'Primo', '')).toBe(false);
  });

  it('does not let the replaced player bring their own replacement', () => {
    expect(canReplaceWithGuest(1, 'Primo', 1)).toBe(false);
  });
});
