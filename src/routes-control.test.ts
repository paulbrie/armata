import { describe, expect, it } from "vitest";
import {
  matchRoute,
  methodAllowed,
  roleAllowed,
  routesTable,
  validateRoutesTable,
  type RouteRule,
} from "@/routes-control";

const table: RouteRule[] = [
  { route: "/", methods: ["GET"], public: true, description: "home" },
  { route: "/docs/*", methods: ["GET"], public: true, description: "docs" },
  { route: "/docs/private", methods: ["GET"], roles: ["admin"], description: "private doc" },
  {
    route: "/api/users/:id",
    methods: ["GET", "PATCH"],
    roles: ["admin", "user"],
    resourceValidator: ({ user, params }) => user.role === "admin" || user.sub === params.id,
    description: "a user",
  },
];

describe("matchRoute", () => {
  it("matches exact routes, ignoring a trailing slash", () => {
    expect(matchRoute(table, "/")?.rule.route).toBe("/");
    expect(matchRoute(table, "/docs/private/")?.rule.route).toBe("/docs/private");
  });

  it("prefers static segments over a wildcard", () => {
    expect(matchRoute(table, "/docs/private")?.rule.route).toBe("/docs/private");
    expect(matchRoute(table, "/docs/a/b")).toMatchObject({ rule: { route: "/docs/*" }, params: { "*": "a/b" } });
    expect(matchRoute(table, "/docs")?.rule.route).toBe("/docs/*");
  });

  it("extracts decoded params", () => {
    expect(matchRoute(table, "/api/users/a%20b")?.params).toEqual({ id: "a b" });
    expect(matchRoute(table, "/api/users/%E0%A4%A")).toBeNull();
  });

  it("returns null for anything not in the table", () => {
    expect(matchRoute(table, "/nope")).toBeNull();
    expect(matchRoute(table, "/api/users")).toBeNull();
    expect(matchRoute(table, "/api/users/1/extra")).toBeNull();
  });
});

describe("methodAllowed / roleAllowed", () => {
  it("allows HEAD wherever GET is", () => {
    expect(methodAllowed(table[0], "head")).toBe(true);
    expect(methodAllowed(table[0], "POST")).toBe(false);
  });

  it("checks the role list", () => {
    expect(roleAllowed(table[2], "admin")).toBe(true);
    expect(roleAllowed(table[2], "user")).toBe(false);
    expect(roleAllowed(table[0], "admin")).toBe(false);
  });
});

describe("validateRoutesTable", () => {
  it("passes the app's table cleanly", () => {
    expect(validateRoutesTable(routesTable)).toEqual({ errors: [], warnings: [] });
  });

  it("keeps the Users page and its API to admins (#430), the count's exact path ahead of an account's", () => {
    expect(matchRoute(routesTable, "/api/admin/users/pending")?.rule).toMatchObject({ route: "/api/admin/users/pending", roles: ["admin"] });
    expect(matchRoute(routesTable, "/api/admin/users/11111111-1111-4111-8111-111111111111")?.rule).toMatchObject({ methods: ["PATCH", "DELETE"], roles: ["admin"] });
    expect(matchRoute(routesTable, "/admin/users")?.rule.roles).toEqual(["admin"]);
  });

  it("reports malformed and contradictory rules", () => {
    const { errors, warnings } = validateRoutesTable([
      { route: "no-slash", methods: ["GET"], public: true, description: "x" },
      { route: "/a/*/b", methods: ["GET"], public: true, description: "x" },
      { route: "/both", methods: ["GET"], public: true, roles: ["admin"], description: "x" },
      { route: "/neither", methods: ["GET"], description: "x" },
      { route: "/items/:id", methods: [], roles: ["user"], description: "x" },
      { route: "/items/:other", methods: ["GET"], roles: ["user"], description: "x" },
    ]);
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('"no-slash" must start with "/"'),
        expect.stringContaining('"*" is only allowed as the last segment'),
        expect.stringContaining('"/both" is public and also lists roles'),
        expect.stringContaining('"/neither" is neither public nor restricted'),
        expect.stringContaining('"/items/:id" allows no methods'),
        expect.stringContaining('"/items/:other" duplicates'),
      ]),
    );
    expect(warnings).toEqual(expect.arrayContaining([expect.stringContaining("no resourceValidator")]));
  });
});
