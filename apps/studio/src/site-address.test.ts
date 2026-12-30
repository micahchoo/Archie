import { expect, it } from "vitest";
import { asSiteAddress } from "./site-address.js";

it.each([
  ["", ""], ["  ", ""],
  ["https://me.example/lib/", "https://me.example/lib/"], ["https://me.example/lib", "https://me.example/lib/"], ["https://me.example", "https://me.example/"],
  ["me.example/lib", "https://me.example/lib/"], ["http://localhost:8080/a", "http://localhost:8080/a/"],
  ["https://me.example/lib/index.html#/letters", "https://me.example/lib/"], ["https://me.example/lib/viewer.html?x=1", "https://me.example/lib/"],
  ["https://me.example/my letters/", "https://me.example/my%20letters/"],
  ["my site", null], ["website", null], ["ftp://me.example/", null], ["https://user:pw@me.example/", null], ["file:///home/me/site/", null],
])("%j is the address %j", (typed, address) => expect(asSiteAddress(typed)).toBe(address));
