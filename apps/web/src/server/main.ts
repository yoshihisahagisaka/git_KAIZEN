import {loadPublicIntake} from './public-intake-routes.js';
import {PgPublicSupportReceiptStore} from './persistence/public-support-receipt.js';
import { PgSupportUnitOfWork } from './persistence/support-repository.js';
import { SupportCommands } from '../../../../packages/application/src/support-commands.js';
import { SupportQueries } from '../../../../packages/application/src/support-queries.js';
import pino from 'pino';
import { loadConfig } from './config.js';
import { createPool, createOidcSessionPool, assertRuntimeRole, assertOidcSessionMinterRole, assertDistinctDatabaseCredentials } from './persistence/database.js';
import { assertSchemaReady } from './persistence/schema-ready.js';
import { PgIdentityStore } from './persistence/identity-store.js';
import { createGoogleProvider } from './auth/oidc.js';
import { createApp } from './app.js';
import { PgJoinUnitOfWork } from './persistence/join-repository.js';
import { JoinCommands } from '../../../../packages/application/src/join-commands.js';
import { JoinQueries } from '../../../../packages/application/src/join-queries.js';
import { randomUUID } from 'node:crypto';
import { PgExploreSearchUnitOfWork } from './persistence/explore-repository.js';
import { ExploreQueries } from '../../../../packages/application/src/explore-queries.js';
import { PgScopedAccessReader } from './persistence/scoped-access-reader.js';
import {PgOperationalSetup} from './persistence/operational-setup.js';
import {PgScopedGrantManager} from './persistence/scoped-grant-manager.js';
import {RegistryEditCommands} from '../../../../packages/application/src/registry-edit-commands.js';
import {PgRegistryEditStore} from './persistence/registry-edit-store.js';
import {PgRegistryReviewReader} from './persistence/registry-review-reader.js';
import {PgOperatorPolicyAdmin} from './persistence/operator-policy-admin.js';
import {PgDeviceWorkObservationSessionStore} from './persistence/device-work-observation-session-store.js';
import {PgRequestTeamsDispatch} from './persistence/request-teams-dispatch.js';
import {loadTeamsDeployment} from './request-teams-config.js';
import {PgServiceRequestStore} from './persistence/service-request-store.js';
import {PgRequestPushStore} from './persistence/request-push-store.js';
import {PgProcedurePageStore} from './persistence/procedure-page-store.js';

import {startPortal} from './portal-app.js';
import {createPortalAdminRouter} from './auth/portal-admin-routes.js';

const logger = pino({ redact: ['password', 'token', 'clientSecret', 'databaseUrl', 'oidcSessionDatabaseUrl', 'req.headers', 'res.headers'] });
async function main() {
  const mode=process.env.FACTACT_SERVING_MODE??'internal';
  if(mode==='portal'){await startPortal(process.env,logger);return;}
  if(mode!=='internal')throw Error('SERVING_MODE_INVALID');
  const config = loadConfig(process.env);
  assertDistinctDatabaseCredentials(config);
  const pool = createPool(config);
  const oidcSessionPool = createOidcSessionPool(config);
  try {
    await assertRuntimeRole(pool);
    await assertOidcSessionMinterRole(oidcSessionPool);
    await assertSchemaReady(pool);
    const provider = await createGoogleProvider(config);
    const uow = new PgJoinUnitOfWork(pool);
    const supportUow = new PgSupportUnitOfWork(pool);
    const exploreUow = new PgExploreSearchUnitOfWork(pool);
    const scopedReader = new PgScopedAccessReader(pool);
    const supportCommands = new SupportCommands(supportUow,
      {id:randomUUID,now:()=>new Date().toISOString()},scopedReader);
    const publicDeployment=loadPublicIntake(process.env,config.origin);
    const identity=new PgIdentityStore(pool,oidcSessionPool);
    const requests=new PgServiceRequestStore(pool);
    const pushSubscriptions=new PgRequestPushStore(pool,identity,requests);
    const app = createApp(config, identity, provider, logger,
      {commands:new JoinCommands(uow,{id:randomUUID,now:()=>new Date().toISOString()}),queries:new JoinQueries(uow)},
      {commands:supportCommands,queries:new SupportQueries(supportUow,{now:()=>new Date().toISOString()})},
      {queries:new ExploreQueries(exploreUow)},scopedReader,new PgScopedGrantManager(pool),scopedReader,
      new RegistryEditCommands(new PgRegistryEditStore(pool)),new PgRegistryReviewReader(pool),
      new PgOperatorPolicyAdmin(pool),new PgDeviceWorkObservationSessionStore(pool),
      new PgProcedurePageStore(pool),requests,new PgRequestTeamsDispatch(pool,loadTeamsDeployment(process.env,config.origin)),publicDeployment?{store:new PgPublicSupportReceiptStore(pool),deployment:publicDeployment}:undefined,pushSubscriptions,createPortalAdminRouter(pool,process.env,config.origin),new PgOperationalSetup(pool));
    const server = app.listen(config.port, () => logger.info({ port: config.port }, 'FACTACT listening'));
    const shutdown = () => {
      server.close(() => { void Promise.all([pool.end(), oidcSessionPool.end()]); });
      setTimeout(() => process.exit(1), 10000).unref();
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
  } catch (error) {
    await pool.end();
    await oidcSessionPool.end();
    throw error;
  }
}
main().catch(() => { logger.fatal('Startup failed; check configuration, apply pending migrations (npm run db:migrate locally), verify the restricted database role and OIDC availability'); process.exitCode = 1; });
