CODENAME: DC-GUEST-ROLES-327

# Fijo and invitado

Definitions: `docs/domain-model/glossary.md#fijo-e-invitado`.

- Never leave a guest without a host.
- Keep every rule in `SeasonRolePolicy` and `GuestClassifier`.
- Write `season_roles` only from a saved list's first placement (`GuestRoleService.recordSaved`) or by the organiser's hand (merging players and `GamePlayerReplacementService` aside).
- A change of role or usual hosts re-saves every unplayed list.
- In the convocatoria, fijos always come before guests.
- Name a guest registered with a host through `PlayerRegistrar` (`Miguel #2`, `GuestNaming`); never register one by its bare first name.
- Show a player outside a game only through `PlayerRepository.labelled`/`labelOf` or `PlayerLabelSql` (`Miguel #2 · de David`); in a game the web adds the game's host in brackets. Keep `listAll` and `nameOf` for matching and editing.
