import { describe, expect, it } from 'vitest';
import { GuestNaming } from './guest-naming.js';

describe('GuestNaming', () => {
  const naming = new GuestNaming();

  it('numbers the first guest of a first name #1, whoever else has it', () => {
    expect(naming.next('Miguel', ['Miguel', 'Ana'])).toBe('Miguel #1');
  });

  it('takes the next number after the highest, ignoring case and accents', () => {
    expect(naming.next('Miguel', ['Miguel #1', 'miguel #3', 'Javi #9'])).toBe(
      'Miguel #4'
    );
    expect(naming.next('José', ['Jose #2'])).toBe('José #3');
  });

  it('knows a stand-in name and its first name', () => {
    expect(naming.isNumbered('Miguel #2')).toBe(true);
    expect(naming.isNumbered('Miguel García')).toBe(false);
    expect(naming.isNumbered('Miguel')).toBe(false);
    expect(naming.baseOf('Miguel #2')).toBe('Miguel');
    expect(naming.baseOf('Miguel')).toBe('Miguel');
  });
});
