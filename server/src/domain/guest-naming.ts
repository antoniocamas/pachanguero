const NUMBERED = /^(.*\S) #(\d+)$/;

/**
 * What a guest the organiser does not know is called: the first name as written plus a number,
 * `Miguel #2`, so two guests (or a guest and a fijo) with one first name are never one name. The
 * number says which one, never who brings them: the host is the game's, written in brackets. A
 * number is a stand-in: the organiser renames the player (`Miguel García`) when they learn more.
 */
export class GuestNaming {
  /** Whether the name is a guest's stand-in name. */
  isNumbered(name: string): boolean {
    return NUMBERED.test(name);
  }

  /** The name without its number: `Miguel #2` is `Miguel`; any other name is its own base. */
  baseOf(name: string): string {
    return NUMBERED.exec(name)?.[1] ?? name;
  }

  /** The first number free for this first name among the names that exist. */
  next(base: string, existing: readonly string[]): string {
    const wanted = base.trim();
    let highest = 0;
    for (const name of existing) {
      const match = NUMBERED.exec(name);
      if (match && this.same(match[1]!, wanted))
        highest = Math.max(highest, Number(match[2]));
    }
    return `${wanted} #${highest + 1}`;
  }

  /** Whether two first names are the same, ignoring case and accents. */
  same(a: string, b: string): boolean {
    return a.localeCompare(b, 'es', { sensitivity: 'base' }) === 0;
  }
}
