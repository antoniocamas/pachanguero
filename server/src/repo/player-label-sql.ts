/**
 * The SQL that spells a player the way a view outside a game shows them. A guest is followed by
 * who usually brings them (`Miguel #2 · de David`, `Juan · de David`): the brackets are kept for
 * the host of one game. A guest is a player whose name is a stand-in number, or whose latest
 * season role is invitado (with no role written: whoever was introduced by someone). The host is
 * the first usual one, else who introduced them. A fijo is just the name; so is a guest with no
 * host known.
 */
export class PlayerLabelSql {
  /** The expression for the player of `alias` (a table of `players`), as one text column. */
  full(alias: string): string {
    return `(${alias}.name || COALESCE(
      (SELECT ' · de ' || COALESCE(
                (SELECT host.name
                   FROM player_hosts usual JOIN players host ON host.id = usual.host_player_id
                  WHERE usual.player_id = ${alias}.id ORDER BY usual.position LIMIT 1),
                (SELECT introducer.name FROM players introducer
                  WHERE introducer.id = ${alias}.introduced_by))
        WHERE ${alias}.name GLOB '* #[0-9]*'
           OR COALESCE(
                (SELECT role.role FROM season_roles role JOIN seasons season ON season.id = role.season_id
                  WHERE role.player_id = ${alias}.id ORDER BY season.starts_on DESC LIMIT 1),
                CASE WHEN ${alias}.introduced_by IS NULL THEN 'fijo' ELSE 'invitado' END
              ) = 'invitado'), ''))`;
  }
}
