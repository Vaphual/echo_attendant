import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const database = new PGlite();
const valid = { firstName: "Alex", nickname: "Lex", middleName: "", lastName: "Morgan", dateOfBirth: "04/12/1995", phone: "(312) 555-0199", email: "fictional@example.com", street: "123 Test Street", apartment: "", city: "Chicago", state: "IL", zip: "60601", country: "US" };
const preUpgradeId = "e55db2a4-3827-441c-a292-8b4e6d07a1d8";
const submit = (data, id = crypto.randomUUID()) => database.query("select public.submit_registration($1::jsonb, $2::uuid) as result", [JSON.stringify(data), id]);
await database.exec("create role anon; create role authenticated; create role service_role bypassrls;");
await database.exec(await readFile(new URL("../supabase/migrations/202612310001_create_echo_registrations.sql", import.meta.url), "utf8"));
const { nickname: _nickname, ...legacyRegistration } = valid;
await submit(legacyRegistration, preUpgradeId);
await database.exec(await readFile(new URL("../supabase/migrations/202612310002_add_registration_nickname.sql", import.meta.url), "utf8"));
await database.exec(await readFile(new URL("../supabase/migrations/202612310003_require_registration_nickname.sql", import.meta.url), "utf8"));
after(async () => {
  await database.close();
});
test("anonymous callers can save valid records, but cannot read or modify the table", async () => {
  await database.exec("set role anon");
  try {
    const id = crypto.randomUUID();
    assert.equal((await submit(valid, id)).rows[0].result.id, id);
    for (const sql of [
      "select * from public.registrations",
      "update public.registrations set first_name = 'Changed'",
      "delete from public.registrations",
      "insert into public.registrations (id) values (gen_random_uuid())"
    ]) await assert.rejects(database.query(sql), /permission denied/i);
  } finally {
    await database.exec("reset role");
  }
});
test("identical retry IDs save once and changed data cannot overwrite an existing submission", async () => {
  const id = crypto.randomUUID();
  await database.exec("set role anon");
  try {
    await submit(valid, id);
    assert.equal((await submit(valid, id)).rows[0].result.id, id);
    await assert.rejects(submit({ ...valid, firstName: "Changed" }, id), /already been used/);
  } finally {
    await database.exec("reset role");
  }
  const saved = await database.query("select count(*)::integer as count, min(first_name) as first_name from public.registrations where id = $1", [id]);
  assert.deepEqual(saved.rows[0], { count: 1, first_name: "Alex" });
});
test("database validation rejects invalid and oversized submissions from anonymous callers", async () => {
  await database.exec("set role anon");
  try {
    for (const change of [
      { firstName: "" },
      { lastName: " " },
      { dateOfBirth: "02/30/2000" },
      { dateOfBirth: "01/01/2999" },
      { email: "invalid" },
      { phone: "123" },
      { zip: "1234" },
      { country: "invalid" },
      { state: "" },
      { street: "x".repeat(151) },
      { middleName: "x".repeat(151) },
      { firstName: 123 },
      { admin: true },
      { street: "x".repeat(17e3) }
    ]) await assert.rejects(submit({ ...valid, ...change }));
    await assert.rejects(submit({}));
    await assert.rejects(submit(null));
    await assert.rejects(submit([]));
  } finally {
    await database.exec("reset role");
  }
});
test("stored fields are normalized; valid leap dates and international postal codes work", async () => {
  const id = crypto.randomUUID();
  await database.exec("set role anon");
  try {
    await submit({ ...valid, firstName: " Alex ", dateOfBirth: "02/29/2000", country: "CA", state: "Ontario", zip: "M5V 2T6" }, id);
  } finally {
    await database.exec("reset role");
  }
  const result = await database.query("select first_name, middle_name, apartment, date_of_birth::text, zip from public.registrations where id = $1", [id]);
  assert.deepEqual(result.rows[0], { first_name: "Alex", middle_name: null, apartment: null, date_of_birth: "2000-02-29", zip: "M5V 2T6" });
});
test("RLS is enabled and both browser roles have no table privileges", async () => {
  const result = await database.query("select relrowsecurity from pg_class where oid = 'public.registrations'::regclass");
  assert.equal(result.rows[0].relrowsecurity, true);
  for (const role of ["anon", "authenticated"]) {
    const grants = await database.query("select has_table_privilege($1, 'public.registrations', 'SELECT,INSERT,UPDATE,DELETE') as allowed", [role]);
    assert.equal(grants.rows[0].allowed, false);
  }
});
test("required nickname migration preserves existing registrations", async () => {
  const result = await database.query("select first_name, nickname from public.registrations where id = $1", [preUpgradeId]);
  assert.deepEqual(result.rows[0], { first_name: "Alex", nickname: null });
});
test("required nicknames are saved, trimmed, validated and included in retry checks", async () => {
  const id = crypto.randomUUID();
  await database.exec("set role anon");
  try {
    await submit({ ...valid, nickname: " Lex " }, id);
    await submit({ ...valid, nickname: "Lex" }, id);
    await assert.rejects(submit({ ...valid, nickname: "Different" }, id), /already been used/);
    await assert.rejects(submit({ ...valid, nickname: "x".repeat(151) }));
    for (const nickname of ["", "   ", "\t", null, undefined, 123]) {
      await assert.rejects(submit({ ...valid, nickname }));
    }
  } finally {
    await database.exec("reset role");
  }
  const result = await database.query("select nickname from public.registrations where id = $1", [id]);
  assert.deepEqual(result.rows[0], { nickname: "Lex" });
});

test("the required-nickname constraint rejects new incomplete records without modifying old rows", async () => {
  await assert.rejects(database.query("update public.registrations set nickname = null where id = $1", [preUpgradeId]), /registration_nickname_required/);
  const result = await database.query("select nickname from public.registrations where id = $1", [preUpgradeId]);
  assert.equal(result.rows[0].nickname, null);
});

test("setup repair upgrades the original schema and can be applied repeatedly", async () => {
  const original = new PGlite();
  const repair = await readFile(new URL("../supabase/repair_registration_setup.sql", import.meta.url), "utf8");
  try {
    await original.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    await original.exec(await readFile(new URL("../supabase/migrations/202612310001_create_echo_registrations.sql", import.meta.url), "utf8"));
    const legacyId = crypto.randomUUID();
    await original.query("select public.submit_registration($1::jsonb, $2::uuid)", [JSON.stringify(legacyRegistration), legacyId]);
    await original.exec(repair);
    await original.exec(repair);
    const saved = await original.query("select first_name, nickname from public.registrations where id = $1", [legacyId]);
    assert.deepEqual(saved.rows[0], { first_name: "Alex", nickname: null });
    await original.exec("set role anon");
    const id = crypto.randomUUID();
    const submit = data => original.query("select public.submit_registration($1::jsonb, $2::uuid) as result", [JSON.stringify(data), id]);
    assert.equal((await submit(valid)).rows[0].result.id, id);
    assert.equal((await submit(valid)).rows[0].result.id, id);
    await assert.rejects(submit({ ...valid, nickname: "" }));
    await assert.rejects(original.query("select * from public.registrations"), /permission denied/i);
  } finally { await original.close(); }
});
test("setup repair also works on a database with all migrations applied", async () => {
  await database.exec(await readFile(new URL("../supabase/repair_registration_setup.sql", import.meta.url), "utf8"));
  await database.exec("set role anon");
  try {
    const id = crypto.randomUUID();
    assert.equal((await submit(valid, id)).rows[0].result.id, id);
    await assert.rejects(database.query("select * from public.registrations"), /permission denied/i);
  } finally { await database.exec("reset role"); }
});
