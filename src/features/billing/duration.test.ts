import { describe, expect, it } from 'vitest';

import { durationInputText, parseDuration } from './duration';

const minutes = (text: string) => {
  const result = parseDuration(text);
  if (!result.ok) throw new Error(`"${text}" was refused: ${result.message}`);
  return result.minutes;
};

const refusal = (text: string) => {
  const result = parseDuration(text);
  if (result.ok) throw new Error(`"${text}" was accepted as ${result.minutes} minutes`);
  return result.message;
};

describe('parseDuration', () => {
  it('reads each of the four forms the PI is told about', () => {
    expect(minutes('1:30')).toBe(90);
    expect(minutes('1.5')).toBe(90);
    expect(minutes('90m')).toBe(90);
    expect(minutes('1h 30m')).toBe(90);
  });

  it('reads close variants', () => {
    expect(minutes(' 2 ')).toBe(120);
    expect(minutes('0:45')).toBe(45);
    expect(minutes('12:05')).toBe(725);
    expect(minutes('.25')).toBe(15);
    expect(minutes('1.5h')).toBe(90);
    expect(minutes('2 hours')).toBe(120);
    expect(minutes('45 min')).toBe(45);
    expect(minutes('45 Minutes')).toBe(45);
    expect(minutes('1h30')).toBe(90);
    expect(minutes('1 h 30 min')).toBe(90);
    expect(minutes('1hr 5m')).toBe(65);
    expect(minutes('24h')).toBe(1440);
  });

  it('rounds decimal hours to the nearest minute, a half minute up', () => {
    // 0.33 h is 19.8 minutes; 0.01 h is 0.6 minutes; 1.01 h is 60.6 minutes.
    expect(minutes('0.33')).toBe(20);
    expect(minutes('0.01')).toBe(1);
    expect(minutes('1.01')).toBe(61);
    // 0.125 has three decimals and is refused rather than guessed.
    expect(refusal('0.125')).toMatch(/like 1:30/);
  });

  it('refuses things that are not a duration, with a plain message', () => {
    for (const text of ['abc', '1:3', '1:60', '1,5', '-1', '1.5.2', 'h', '1:30:00', '90s', '1h -5m']) {
      expect(refusal(text)).toMatch(/hours and minutes, like 1:30, 1\.5, 90m or 1h 30m/);
    }
    expect(refusal('')).toMatch(/Enter how long/);
    expect(refusal('   ')).toMatch(/Enter how long/);
  });

  it('refuses zero', () => {
    for (const text of ['0', '0:00', '0m', '0h 0m', '0.0']) expect(refusal(text)).toMatch(/more than zero/);
  });

  it('refuses more than 24 hours in one entry', () => {
    expect(refusal('24:01')).toMatch(/at most 24 hours/);
    expect(refusal('1441m')).toMatch(/at most 24 hours/);
    expect(refusal('99999m')).toMatch(/at most 24 hours/);
  });

  it('says a plain number is hours when a large one looks like minutes', () => {
    expect(refusal('90')).toMatch(/90 hours .* type 90m/);
  });
});

describe('durationInputText', () => {
  it('writes minutes in a form the box reads back exactly', () => {
    for (const value of [1, 45, 60, 90, 725, 1440]) expect(minutes(durationInputText(value))).toBe(value);
    expect(durationInputText(90)).toBe('1:30');
    expect(durationInputText(5)).toBe('0:05');
  });
});
