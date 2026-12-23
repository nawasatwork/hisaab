import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import type { TestProject } from "vitest/node";
import { provisionLogins, runMigrations } from "../../src/db/migrate";

/**
 * Builds the integration-test database once for the whole run:
 *   1. a real Postgres: CI provides one as a service (TEST_OWNER_DATABASE_URL),
 *      locally we start a throwaway container with Testcontainers;
 *   2. migrations applied by the same code production uses;
 *   3. hisaab_app and hisaab_auth given test passwords, so tests connect as
 *      the real roles the deployed code uses.
 *
 * Postgres 17 matches the Neon default we deploy to.
 */
const APP_PASSWORD = "test-only-app-password";
const AUTH_PASSWORD = "test-only-auth-password";

declare module "vitest" {
  export interface ProvidedContext {
    ownerUrl: string;
    appUrl: string;
    authUrl: string;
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
  await provisionLogins(ownerUrl, { hisaab_app: APP_PASSWORD, hisaab_auth: AUTH_PASSWORD });

  const appUrl = new URL(ownerUrl);
  appUrl.username = "hisaab_app";
  appUrl.password = APP_PASSWORD;

  project.provide("ownerUrl", ownerUrl);
  const authUrl = new URL(ownerUrl);
  authUrl.username = "hisaab_auth";
  authUrl.password = AUTH_PASSWORD;

  project.provide("appUrl", appUrl.toString());
  project.provide("authUrl", authUrl.toString());

  return async () => {
    await container?.stop();
  };
}
