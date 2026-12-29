'use strict';

/**
 * What a block of selected cells adds up to.
 *
 * The spreadsheet habit: drag over some numbers, glance at the status bar,
 * know the total — without writing `select sum(...)` to find out.
 *
 * Values arrive as the text the server sent, so "0.10" and "0.20" are strings.
 * Adding them as floating point gives 0.30000000000000004, which is exactly
 * the sort of thing a person checking an invoice total should never be shown.
 * So plain decimals are added as scaled integers and come out exact; floating
 * point is only used when a value is already in exponent form, where exactness
 * was lost before it got here.
 */

const PLAIN = /^[+-]?\d+(\.\d+)?$/;
const FLOATY = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

/** "12.50" at scale 3 -> 12500n */
function toScaled(s, scale) {
  const neg = s[0] === '-';
  const body = s.replace(/^[+-]/, '');
  const [int, frac = ''] = body.split('.');
  const n = BigInt(int + frac.padEnd(scale, '0'));
  return neg ? -n : n;
}

/**
 * 12500n at scale 3 -> "12.500", or "12.5" with `trim`.
 *
 * The scale is kept by default: a column of prices to two places should total
 * to two places, and "1,200.5" beside "1,199.25" reads as a mistake.
 */
function fromScaled(n, scale, trim = false) {
  const neg = n < 0n;
  const digits = (neg ? -n : n).toString().padStart(scale + 1, '0');
  const int = digits.slice(0, digits.length - scale);
  let frac = scale ? digits.slice(digits.length - scale) : '';
  if (trim) frac = frac.replace(/0+$/, '');
  return `${neg ? '-' : ''}${int}${frac ? `.${frac}` : ''}`;
}

/** Thousands separators on the integer part, decimals left exactly as they are. */
function pretty(s) {
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(String(s));
  if (!m) return String(s);
  return `${m[1]}${m[2].replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${m[3] || ''}`;
}

/**
 * summarize(values) -> { count, filled, nulls, numeric, sum, avg, min, max }
 *
 * `count` is every cell, `filled` the ones that are not NULL, and `numeric`
 * the ones that are numbers. The numeric figures are strings, or null when
 * nothing selected is a number.
 */
function summarize(values) {
  const out = { count: values.length, filled: 0, nulls: 0, numeric: 0, sum: null, avg: null, min: null, max: null };
  const nums = [];
  for (const v of values) {
    if (v === null || v === undefined) { out.nulls++; continue; }
    out.filled++;
    const s = String(v).trim();
    if (s !== '' && FLOATY.test(s)) nums.push(s);
  }
  out.numeric = nums.length;
  if (!nums.length) return out;

  const exact = nums.every((s) => PLAIN.test(s) && s.replace(/^[+-]?\d+\.?/, '').length <= 30);
  if (exact) {
    const scale = nums.reduce((m, s) => Math.max(m, (s.split('.')[1] || '').length), 0);
    let sum = 0n;
    let min = null;
    let max = null;
    for (const s of nums) {
      const n = toScaled(s, scale);
      sum += n;
      if (min === null || n < min) min = n;
      if (max === null || n > max) max = n;
    }
    out.sum = fromScaled(sum, scale);
    out.min = fromScaled(min, scale);
    out.max = fromScaled(max, scale);
    // An average is a division, so it cannot be exact in general. It is
    // carried two places past the inputs and then trimmed: enough to tell
    // 1.67 from 1.5, without six digits of tail on a column of prices.
    const avgScale = scale + 2;
    const scaledSum = sum * (10n ** 2n);
    const count = BigInt(nums.length);
    const half = count / 2n;
    const rounded = scaledSum >= 0n ? (scaledSum + half) / count : -((-scaledSum + half) / count);
    out.avg = fromScaled(rounded, avgScale, true);
    return out;
  }

  const floats = nums.map(Number);
  const sum = floats.reduce((a, b) => a + b, 0);
  const trim = (n) => String(Number(n.toPrecision(12)));
  out.sum = trim(sum);
  out.avg = trim(sum / floats.length);
  out.min = trim(Math.min(...floats));
  out.max = trim(Math.max(...floats));
  return out;
}

/** The status-bar line for a selection, or '' when it is a single cell. */
function describe(values) {
  if (values.length < 2) return '';
  const s = summarize(values);
  const bits = [`${s.count.toLocaleString('en-US')} cells`];
  if (s.nulls) bits.push(`${s.nulls.toLocaleString('en-US')} null`);
  if (s.numeric) {
    bits.push(`sum ${pretty(s.sum)}`);
    if (s.numeric > 1) {
      bits.push(`avg ${pretty(s.avg)}`);
      bits.push(`min ${pretty(s.min)}`);
      bits.push(`max ${pretty(s.max)}`);
    }
    // Saying so when some of the cells were left out of the arithmetic, since
    // a sum over "most of what you selected" reads like a sum over all of it.
    if (s.numeric < s.filled) bits.push(`${s.numeric.toLocaleString('en-US')} numeric`);
  }
  return bits.join(' · ');
}

module.exports = { summarize, describe, pretty };
