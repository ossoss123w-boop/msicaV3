import assert from "node:assert/strict";
import test from "node:test";
import { getSeoForView, normalizePathname, parsePathnameToView, viewToPathname } from "./routes.ts";

test("parsePathnameToView maps known Spanish and English routes and sends unknown paths to not_found", () => {
  assert.equal(parsePathnameToView("/"), "home");
  assert.equal(parsePathnameToView("/index.html"), "home");
  assert.equal(parsePathnameToView("/explorar/"), "explore");
  assert.equal(parsePathnameToView("/biblioteca"), "library");
  assert.equal(parsePathnameToView("/offline"), "offline");
  assert.equal(parsePathnameToView("/transferir"), "transfer");
  assert.equal(parsePathnameToView("/jam"), "jam");
  assert.equal(parsePathnameToView("/privacidad"), "privacy");
  assert.equal(parsePathnameToView("/terminos"), "terms");
  assert.equal(parsePathnameToView("/ruta-inexistente-404"), "not_found");
  assert.equal(parsePathnameToView("/foo/bar"), "not_found");
});

test("viewToPathname maps every valid view and leaves not_found null", () => {
  assert.equal(viewToPathname("home"), "/");
  assert.equal(viewToPathname("privacy"), "/privacidad");
  assert.equal(viewToPathname("terms"), "/terminos");
  assert.equal(viewToPathname("not_found"), null);
});

test("normalizePathname strips trailing slashes, query strings, and hashes", () => {
  assert.equal(normalizePathname("/Privacidad/?ref=footer#top"), "/privacidad");
  assert.equal(normalizePathname("/"), "/");
});

test("getSeoForView sets index, follow on real pages and noindex, follow on 404", () => {
  const home = getSeoForView("home");
  assert.ok(home.title.length >= 25 && home.title.length <= 65);
  assert.ok(home.description.length >= 80 && home.description.length <= 165);
  assert.equal(home.robots, "index, follow");

  const notFound = getSeoForView("not_found");
  assert.equal(notFound.robots, "noindex, follow");
});
