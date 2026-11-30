import pg from "pg";
import { migrate, setSecrets } from "../db/migrate";
import { seed } from "../db/seed";
import { ADMIN_URL, SCOPE_SECRET, TEST_DB } from "./env";

export default async function () {
  const root = new pg.Client({ connectionString: ADMIN_URL });
  await root.connect();
  await root.query(`drop database if exists ${TEST_DB} with (force)`);
  await root.query(`create database ${TEST_DB}`);
  await root.end();
  const admin = new pg.Client({ connectionString: ADMIN_URL.replace(/\/postgres$/, `/${TEST_DB}`) });
  await admin.connect();
  for (const w of await migrate(admin)) console.warn("migration warning:", w);
  await setSecrets(admin, { app: "app-local", query: "query-local", scope: SCOPE_SECRET });
  await seed(admin);
  await admin.end();
}
