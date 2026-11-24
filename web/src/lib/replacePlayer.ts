type Named = { id: number; name: string };

/** Who can take a player's place in a game: anyone known who is not already in it. */
export const replacementChoices = <T extends Named>(
  everyone: readonly T[],
  inGame: readonly Named[]
): T[] => {
  const taken = new Set(inGame.map(p => p.id));
  return everyone.filter(p => !taken.has(p.id));
};

/** Whether the two choices make a change that can be asked for. */
export const canReplace = (from: number | '', to: number | ''): boolean =>
  from !== '' && to !== '' && from !== to;
