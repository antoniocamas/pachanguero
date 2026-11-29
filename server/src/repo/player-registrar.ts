import { GuestNaming } from '../domain/guest-naming.js';
import { NameMatcher } from '../domain/name-matcher.js';
import type { NameMatch } from '../domain/name-matcher.js';
import type { AliasRepository } from './alias-repository.js';
import type {
  PlayerRepository,
  RegisteredPlayer,
} from './player-repository.js';

export type Registration =
  | { outcome: 'registered'; player: RegisteredPlayer }
  | {
      outcome: 'collision';
      match: Exclude<NameMatch, { outcome: 'unresolved' }>;
    };

/**
 * Registers a new player unless the name already belongs to someone, whether
 * as their name or as an alias. A collision is reported in the same shape a
 * pasted line gets, so it can be resolved through the same view.
 */
export class PlayerRegistrar {
  private readonly naming = new GuestNaming();

  constructor(
    private readonly players: PlayerRepository,
    private readonly aliases: AliasRepository
  ) {}

  /**
   * A player registered with someone who brings them is a guest the organiser may not know: they
   * get the next stand-in name (`Miguel #2`), so a first name a fijo already has is no collision.
   */
  register(name: string, introducedBy?: number): Registration {
    if (introducedBy !== undefined)
      return this.registerGuest(name, introducedBy);
    const matcher = new NameMatcher(
      this.players.listAll(),
      this.aliases.listAll()
    );
    const found = matcher.match(name);
    if (found.outcome !== 'unresolved') {
      return { outcome: 'collision', match: found };
    }
    return {
      outcome: 'registered',
      player: this.players.register(name, introducedBy),
    };
  }

  private registerGuest(name: string, introducedBy: number): Registration {
    const typed = this.naming.isNumbered(name.trim())
      ? name.trim()
      : this.naming.next(
          name,
          this.players.listAll().map(p => p.name)
        );
    const taken = this.players.findByName(typed)[0];
    if (taken)
      return {
        outcome: 'collision',
        match: { outcome: 'matched', playerId: taken.id },
      };
    return {
      outcome: 'registered',
      player: this.players.register(typed, introducedBy),
    };
  }
}
