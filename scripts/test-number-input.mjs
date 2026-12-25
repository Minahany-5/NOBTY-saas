#!/usr/bin/env node
/**
 * Unit tests for the number parsing that sits in front of every money/duration
 * field (src/lib/number-input.ts).
 *
 * These exist because a `<input type="number">` silently refuses `١٥٠` and
 * `150,50`, which is how an Arabic-speaking owner ended up unable to add a service.
 */
import assert from "node:assert/strict";
import { normalizeDigits, parseMoney, parseWholeNumber } from "../src/lib/number-input.ts";

const checks = [];
const test = (name, run) => {
  try {
    run();
    checks.push(true);
    console.log(`PASS  ${name}`);
  } catch (error) {
    checks.push(false);
    console.log(`FAIL  ${name}\n      ${error instanceof Error ? error.message : error}`);
  }
};

test("Arabic-Indic digits become ASCII", () => {
  assert.equal(normalizeDigits("١٥٠"), "150");
  assert.equal(normalizeDigits("٣٠ دقيقة"), "30دقيقة");
  assert.equal(normalizeDigits("۰۱۲۳"), "0123");
});

test("Arabic separators and spaces are normalised", () => {
  assert.equal(normalizeDigits("١٥٠٫٥"), "150.5");
  assert.equal(normalizeDigits("1٬200"), "1200");
  assert.equal(normalizeDigits("1 200"), "1200");
});

test("money is read the way people type it", () => {
  assert.equal(parseMoney("150"), 150);
  assert.equal(parseMoney("150.5"), 150.5);
  assert.equal(parseMoney("150,50"), 150.5);
  assert.equal(parseMoney("١٥٠"), 150);
  assert.equal(parseMoney("١٥٠٫٧٥"), 150.75);
  assert.equal(parseMoney("1 200"), 1200);
  assert.equal(parseMoney(0), 0);
});

test("bad money is refused instead of guessed", () => {
  for (const bad of ["", "  ", "abc", "-5", "1.234", "1e5", "12.3.4", "150.999", null, undefined, "1000001"]) {
    assert.equal(parseMoney(bad), null, `expected ${JSON.stringify(bad)} to be refused`);
  }
});

test("whole numbers respect the range", () => {
  assert.equal(parseWholeNumber("30", 5, 480), 30);
  assert.equal(parseWholeNumber("٣٠", 5, 480), 30);
  assert.equal(parseWholeNumber("45.00", 5, 480), 45);
  assert.equal(parseWholeNumber("0", 5, 480), null);
  assert.equal(parseWholeNumber("481", 5, 480), null);
  assert.equal(parseWholeNumber("30.5", 5, 480), null);
  assert.equal(parseWholeNumber("", 5, 480), null);
  assert.equal(parseWholeNumber("abc", 5, 480), null);
});

test("a buffer of zero is a valid whole number", () => {
  assert.equal(parseWholeNumber("0", 0, 120), 0);
});

const failed = checks.filter((ok) => !ok).length;
console.log(`\nNumber input: ${checks.length - failed}/${checks.length} checks passed.`);
process.exit(failed === 0 ? 0 : 1);
