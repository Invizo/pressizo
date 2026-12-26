import { randomInt } from "node:crypto";

/** The code of a connection: the last part of the address its tools connect to. */

const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
export const CODE = /^[a-hjkmnp-z2-9]{16}$/;

/** Easy to read out and to tell apart: no i, l, o, 0 or 1. 16 of 31 characters are 79 bits. */
export const newCode = (): string =>
  Array.from({ length: 16 }, () => LETTERS[randomInt(0, LETTERS.length)]).join("");
