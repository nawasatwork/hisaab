import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import type { TestProject } from "vitest/node";
import { provisionAppLogin, runMigrations } from "../../src/db/migrate";

/**
 * Builds the integration-test database once for the whole run:
 *   1. a real Postgres: CI provides one as a service (TEST_OWNER_DATABASE_URL),
 *      locally we start a throwaway container with Testcontainers;
 *   2. migrations applied by the same code production uses;
 *   3. hisaab_app given a test password, so tests can connect as the app.
 *
 * Postgres 17 matches the Neon default we deploy to.
 */
const APP_PASSWORD = "test-only-app-password";

declare module "vitest" {
  export interface ProvidedContext {
    ownerUrl: string;
    appUrl: string;
  }
}

export default async function setup(project: TestProject) {
  let container: StartedPostgreSqlContainer | undefined;
  let ownerUrl = process.env.TEST_OWNER_DATABASE_URL;

  if (!ownerUrl) {
    container = await new PostgreSqlContainer("postgres:17-alpine").start();
    ownerUrl = container.getConnectionUri();
  }

  await runMigrations(ownerUrl);
  await provisionAppLogin(ownerUrl, APP_PASSWORD);

  const appUrl = new URL(ownerUrl);
  appUrl.username = "hisaab_app";
  appUrl.password = APP_PASSWORD;

  project.provide("ownerUrl", ownerUrl);
  project.provide("appUrl", appUrl.toString());

  return async () => {
    await container?.stop();
  };
}
