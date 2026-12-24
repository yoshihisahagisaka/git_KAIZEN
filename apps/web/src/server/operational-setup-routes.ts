import {Router} from 'express';
import {setupQuery,serviceSetup,partySetup,recipientSetup,staffInvite,staffStop,providerSetup,type OperationalSetup} from './persistence/operational-setup.js';
export function operationalSetupRoutes(setup:OperationalSetup){
 const router=Router();
 router.get('/admin/operational-setup',async(req,res)=>res.json({ok:true,data:await setup.overview(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,setupQuery.parse(req.query))}));
 router.post('/admin/operational-setup/service',async(req,res)=>res.json({ok:true,data:await setup.create(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,serviceSetup.parse(req.body))}));
 router.post('/admin/operational-setup/party',async(req,res)=>res.json({ok:true,data:await setup.party(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,partySetup.parse(req.body))}));
 router.post('/admin/operational-setup/recipient',async(req,res)=>res.json({ok:true,data:await setup.attach(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,recipientSetup.parse(req.body))}));
 router.post('/admin/operational-setup/invite',async(req,res)=>res.json({ok:true,data:await setup.invite(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,staffInvite.parse(req.body))}));
 router.post('/admin/operational-setup/stop',async(req,res)=>res.json({ok:true,data:await setup.stop(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,staffStop.parse(req.body))}));
 router.post('/admin/operational-setup/provider',async(req,res)=>res.json({ok:true,data:await setup.provider(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,providerSetup.parse(req.body))}));
 return router;
}
