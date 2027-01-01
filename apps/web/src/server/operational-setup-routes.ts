import {Router} from 'express';
import {contractFolderQuery,contractFolderSetting} from './persistence/operational-setup.js';
import {setupQuery,serviceSetup,partySetup,recipientSetup,personRecipientSetup,personRecipientSearch,contractRecipientBind,contractRecipientRevoke,contractRecipientQuery,staffInvite,staffStop,providerSetup,type OperationalSetup} from './persistence/operational-setup.js';
export function operationalSetupRoutes(setup:OperationalSetup){
 const router=Router();
 router.get('/admin/operational-setup/contract-folder',async(req,res)=>res.json({ok:true,
  data:await setup.contractFolder(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,contractFolderQuery.parse(req.query))}));
 router.post('/admin/operational-setup/contract-folder',async(req,res)=>res.json({ok:true,
  data:await setup.setContractFolder(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,contractFolderSetting.parse(req.body))}));
 router.get('/admin/operational-setup',async(req,res)=>res.json({ok:true,data:await setup.overview(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,setupQuery.parse(req.query))}));
 router.get('/admin/operational-setup/contract-recipients',async(req,res)=>res.json({ok:true,data:await setup.contractRecipients(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,contractRecipientQuery.parse(req.query))}));
 router.post('/admin/operational-setup/service',async(req,res)=>res.json({ok:true,data:await setup.create(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,serviceSetup.parse(req.body))}));
 router.post('/admin/operational-setup/party',async(req,res)=>res.json({ok:true,data:await setup.party(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,partySetup.parse(req.body))}));
 router.post('/admin/operational-setup/recipient',async(req,res)=>res.json({ok:true,data:await setup.attach(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,recipientSetup.parse(req.body))}));
 router.post('/admin/operational-setup/person-recipient',async(req,res)=>res.json({ok:true,data:await setup.attachPerson(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,personRecipientSetup.parse(req.body))}));
 router.post('/admin/operational-setup/person-recipient/search',async(req,res)=>res.json({ok:true,data:await setup.personCandidates(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,personRecipientSearch.parse(req.body))}));
 router.post('/admin/operational-setup/contract-recipients/bind',async(req,res)=>res.json({ok:true,data:await setup.bindRecipients(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,contractRecipientBind.parse(req.body))}));
 router.post('/admin/operational-setup/contract-recipients/revoke',async(req,res)=>res.json({ok:true,data:await setup.revokeRecipientBinding(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,contractRecipientRevoke.parse(req.body))}));
 router.post('/admin/operational-setup/invite',async(req,res)=>res.json({ok:true,data:await setup.invite(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,staffInvite.parse(req.body))}));
 router.post('/admin/operational-setup/stop',async(req,res)=>res.json({ok:true,data:await setup.stop(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,staffStop.parse(req.body))}));
 router.post('/admin/operational-setup/provider',async(req,res)=>res.json({ok:true,data:await setup.provider(res.locals.sessionTokenHash,res.locals.session.operator.tenantId,providerSetup.parse(req.body))}));
 return router;
}
