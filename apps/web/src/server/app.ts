import {publicIntakeRoutes,type PublicIntakeDeployment} from './public-intake-routes.js';
import type {PgPublicSupportReceiptStore} from './persistence/public-support-receipt.js';
import {requestBrand,requestPwaRoutes} from './request-pwa.js';
import { supportRoutes, type SupportServices } from './support-routes.js';
import type {PgRequestTeamsDispatch} from './persistence/request-teams-dispatch.js';
import {serviceRequestRoutes} from './service-request-routes.js';
import {requestPushRoutes} from './request-push-routes.js';
import type {PgRequestPushStore} from './persistence/request-push-store.js';
import type {PgServiceRequestStore} from './persistence/service-request-store.js';
import {procedurePageRoutes} from './procedure-page-routes.js';
import type {PgProcedurePageStore} from './persistence/procedure-page-store.js';
import express, { type ErrorRequestHandler, type Router } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import type { Logger } from 'pino';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { Config } from './config.js';
import type { IdentityStore } from '../../../../packages/application/src/operator-session.js';
import type { IdentityProvider } from './auth/oidc.js';
import { createAuthRouter } from './auth/routes.js';
import { commandBoundary } from './auth/command-boundary.js';
import { joinRoutes, type JoinServices } from './join-routes.js';
import { DomainError } from '../../../../packages/domain/src/join.js';
import { ZodError } from 'zod';
import { exploreRoutes, type ExploreServices } from './explore-routes.js';
import { scopedSupportRoutes, type ScopedSupportReader } from './scoped-support-routes.js';
import {operationalSetupRoutes} from './operational-setup-routes.js';
import type {OperationalSetup} from './persistence/operational-setup.js';
import {scopedGrantRoutes} from './scoped-grant-routes.js';
import type {ScopedGrantManager} from './persistence/scoped-grant-manager.js';
import {scopedRegistryRoutes,type ScopedRegistryReader} from './scoped-registry-routes.js';
import type {RegistryEditCommands} from '../../../../packages/application/src/registry-edit-commands.js';
import {registryReviewRoutes,type RegistryReviewReader} from './registry-review-routes.js';
import {operatorPolicyAdminRoutes} from './operator-policy-admin-routes.js';
import type {OperatorPolicyAdmin} from './persistence/operator-policy-admin.js';
import {deviceWorkObservationRoutes,type AuthenticatedDeviceWorkObservationStore} from './device-work-observation-routes.js';

export function createApp(config: Config, store: IdentityStore, provider: IdentityProvider, logger: Logger, join?: JoinServices, support?: SupportServices, explore?: ExploreServices, scopedSupport?: ScopedSupportReader, scopedGrantManager?: ScopedGrantManager, scopedRegistry?: ScopedRegistryReader, registryEditCommands?: RegistryEditCommands, registryReview?: RegistryReviewReader, operatorPolicyAdmin?: OperatorPolicyAdmin, deviceWorkObservationStore?: AuthenticatedDeviceWorkObservationStore, procedurePageStore?: PgProcedurePageStore, serviceRequestStore?: PgServiceRequestStore, teamsDispatcher?: PgRequestTeamsDispatch, publicIntake?:{store:PgPublicSupportReceiptStore;deployment:PublicIntakeDeployment},requestPushStore?:PgRequestPushStore,portalAdmin?:Router,operationalSetup?:OperationalSetup) {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: config.nodeEnv === 'production' ? [] : null } } }));
  // ADAPT: portal src/server.ts. Do not log callback query strings, cookies or token-bearing headers.
  app.use(pinoHttp({ logger, genReqId: () => randomUUID(), serializers: {
    req: req => ({ id: req.id, method: req.method, path: String(req.url).split('?')[0] }),
    res: res => ({ statusCode: res.statusCode }),
  } }));
  app.use((_req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });
  app.use(cookieParser());
  app.use(express.json({ limit: '16kb' }));
  const brand=requestBrand(process.env);
  app.use(requestPwaRoutes(brand));
  if(publicIntake)app.use(publicIntakeRoutes(publicIntake.store,publicIntake.deployment));
  app.use(commandBoundary(config, store));
  app.get('/portal-mode',(_req,res)=>res.set('Cache-Control','no-store').json({external:false,admin:!!portalAdmin}));
  if(portalAdmin)app.use('/api',portalAdmin);
  if(operationalSetup)app.use('/api',operationalSetupRoutes(operationalSetup));
  app.get('/healthz', (_req, res) => res.json({ ok: true }));
  app.use(createAuthRouter(config, store, provider));
  if (join) app.use('/api',joinRoutes(join));
  if (support) app.use('/api',supportRoutes(support));
  if (explore) app.use('/api',exploreRoutes(explore));
  if (scopedSupport) app.use('/api',scopedSupportRoutes(scopedSupport,support?.commands));
  if (scopedGrantManager) app.use('/api',scopedGrantRoutes(scopedGrantManager));
  if (scopedRegistry) app.use('/api',scopedRegistryRoutes(scopedRegistry,registryEditCommands));
  if (registryReview && registryEditCommands) app.use('/api',registryReviewRoutes(registryReview,registryEditCommands));
  if (operatorPolicyAdmin) app.use('/api',operatorPolicyAdminRoutes(operatorPolicyAdmin));
  if (deviceWorkObservationStore) app.use('/api',deviceWorkObservationRoutes(deviceWorkObservationStore));
  if (serviceRequestStore) app.use('/api',serviceRequestRoutes(serviceRequestStore,teamsDispatcher));
  if (requestPushStore) app.use('/api',requestPushRoutes(requestPushStore));
  if (procedurePageStore) app.use('/api',procedurePageRoutes(procedurePageStore));
  app.use('/api', (_req, res) => res.status(404).json({ ok: false, error: { code: 'NOT_FOUND' } }));
  app.use('/auth', (_req, res) => res.sendStatus(404));
  app.use(express.static(resolve('dist/client')));
  app.get('/portal/:slug',(req,res)=>{if(req.params.slug!==brand.slug){res.sendStatus(404);return;}res.set('Cache-Control','no-store').sendFile(resolve('dist/client/index.html'));});
  app.get('/requests/:id', (_req,res) => res.sendFile(resolve('dist/client/index.html')));
  app.get('/support/cti', (_req,res)=>{
    res.set({
     'Cache-Control':'no-store',
     'Referrer-Policy':'no-referrer',
     'X-Robots-Tag':'noindex, nofollow'
    });
    res.sendFile(resolve('dist/client/index.html'));
  });
  app.get('/', (_req, res) => res.sendFile(resolve('dist/client/index.html')));
  const errors: ErrorRequestHandler = (error: unknown, req, res, _next) => {
    if (error instanceof DomainError) { res.status(error.status).json({ok:false,error:{code:error.code,message:error.message},correlationId:req.id}); return; }
    if (error instanceof ZodError || (error instanceof SyntaxError && 'body' in error)) { res.status(400).json({ok:false,error:{code:'INVALID_INPUT',message:'入力内容を確認してください。'},correlationId:req.id}); return; }
    // Avoid provider/DB error bodies that can contain SQL parameters or tokens.
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
    // SQLSTATE only, never SQL text, detail, parameters or provider response bodies.
    const databaseCode = typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : undefined;
    req.log.error({ correlationId: req.id, databaseCode }, 'Request failed');
    res.status(500).json({ ok: false, error: { code: 'INTERNAL_ERROR', message: '処理を完了できませんでした。' }, correlationId: req.id });
  };
  app.use(errors);
  return app;
}
