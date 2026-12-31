import { Router } from 'express';
import { authenticate } from '../../shared/middleware/authenticate.js';
import { authorize } from '../../shared/middleware/authorize.js';
import { logoUpload } from '../../shared/middleware/logoUpload.js';
import * as ctrl from './admin.controller.js';

const router = Router();

// ─── KYC ─────────────────────────────────────────────────────────────────────
router.get('/kyc-queue',                               authenticate, authorize('admin:kyc'),     ctrl.getKycQueue);
router.put('/tenants/:id/kyc/:userId/approve',         authenticate, authorize('admin:kyc'),     ctrl.approveUserKyc);
router.put('/tenants/:id/kyc/:userId/reject',          authenticate, authorize('admin:kyc'),     ctrl.rejectUserKyc);

// ─── Tenant management ────────────────────────────────────────────────────────
router.get('/tenants',                                 authenticate, authorize('tenants:view'),   ctrl.listTenants);
router.post('/tenants',                                authenticate, authorize('tenants:create'), ctrl.createTenant);
router.get('/tenants/:id',                             authenticate, authorize('tenants:view'),   ctrl.getTenant);
router.put('/tenants/:id',                             authenticate, authorize('tenants:update'), ctrl.updateTenant);
router.put('/tenants/:id/status',                      authenticate, authorize('tenants:update'), ctrl.updateTenantStatus);
router.get('/tenants/:id/provider-config',             authenticate, authorize('tenants:view'),   ctrl.getProviderConfig);
router.put('/tenants/:id/provider-config',             authenticate, authorize('tenants:update'), ctrl.updateProviderConfig);
router.get('/tenants/:id/users',                       authenticate, authorize('tenants:view'),   ctrl.listTenantUsers);
router.post('/tenants/:id/users/:userId/invite-link',   authenticate, authorize('tenants:update'), ctrl.reissueTenantInvite);
router.get('/tenants/:id/contact',                     authenticate, authorize('tenants:view'),   ctrl.getTenantContact);
router.get('/tenants/:id/beneficiaries',               authenticate, authorize('tenants:view'),   ctrl.listTenantBeneficiaries);
router.get('/tenants/:id/accounts',                    authenticate, authorize('tenants:view'),   ctrl.listTenantAccounts);
router.get('/tenants/:id/fee-config',                  authenticate, authorize('fees:view'),   ctrl.listFeeConfigs);
router.post('/tenants/:id/fee-config',                 authenticate, authorize('fees:manage'), ctrl.createFeeConfig);
router.put('/tenants/:id/fee-config/:feeId',           authenticate, authorize('fees:manage'), ctrl.updateFeeConfig);
router.delete('/tenants/:id/fee-config/:feeId',        authenticate, authorize('fees:manage'), ctrl.deleteFeeConfig);

// ─── Global fee config ────────────────────────────────────────────────────────
router.get('/fee-config',                              authenticate, authorize('fees:global'), ctrl.listGlobalFeeConfigs);
router.post('/fee-config',                             authenticate, authorize('fees:global'), ctrl.createGlobalFeeConfig);
router.put('/fee-config/:feeId',                       authenticate, authorize('fees:global'), ctrl.updateGlobalFeeConfig);
router.delete('/fee-config/:feeId',                    authenticate, authorize('fees:global'), ctrl.deleteGlobalFeeConfig);

// ─── Per-tenant provider credentials (Zoqq etc.) ─────────────────────────────
router.get('/tenants/:id/provider-credentials',            authenticate, authorize('tenants:view'),   ctrl.getProviderCredentials);
router.put('/tenants/:id/provider-credentials',            authenticate, authorize('tenants:update'), ctrl.setProviderCredentials);
router.post('/tenants/:id/provider-credentials/test',      authenticate, authorize('tenants:update'), ctrl.testProviderCredentials);

// ─── Per-tenant default provider ─────────────────────────────────────────────
router.put('/tenants/:id/default-provider',                authenticate, authorize('tenants:update'), ctrl.setDefaultProvider);

// ─── Per-tenant corridor CRUD ─────────────────────────────────────────────────
router.post('/tenants/:id/provider-config',                authenticate, authorize('tenants:update'), ctrl.addTenantCorridor);
router.delete('/tenants/:id/provider-config/:corridorId',  authenticate, authorize('tenants:update'), ctrl.deleteTenantCorridor);

// ─── Global provider defaults ─────────────────────────────────────────────────
router.get('/provider-defaults',                           authenticate, authorize('admin:*'),        ctrl.getGlobalProviders);
router.post('/provider-defaults',                          authenticate, authorize('admin:*'),        ctrl.addGlobalProvider);
router.delete('/provider-defaults/:corridorId',            authenticate, authorize('admin:*'),        ctrl.deleteGlobalProvider);

// ─── KYC document serving ─────────────────────────────────────────────────────
router.get('/tenants/:id/kyc/:userId/documents/:storedAs', authenticate, authorize('tenants:view'), ctrl.serveKycDocument);

// ─── Per-client branding ──────────────────────────────────────────────────────
router.get('/global-theme',                            authenticate, authorize('tenants:view'),   ctrl.getGlobalTheme);
// '*:*' is held by super admins only
router.put('/global-theme/source',                     authenticate, authorize('*:*'),            ctrl.setGlobalBrandingSource);
router.get('/tenants/:id/branding',                    authenticate, authorize('tenants:view'),   ctrl.getClientTheme);
router.put('/tenants/:id/branding',                    authenticate, authorize('tenants:update'), ctrl.updateClientTheme);
router.delete('/tenants/:id/branding',                 authenticate, authorize('tenants:update'), ctrl.resetClientTheme);
router.post('/tenants/:id/branding/logo',              authenticate, authorize('tenants:update'), logoUpload, ctrl.uploadClientLogo);
router.delete('/tenants/:id/branding/logo',            authenticate, authorize('tenants:update'), ctrl.removeClientLogo);
router.post('/tenants/:id/branding/favicon',           authenticate, authorize('tenants:update'), logoUpload, ctrl.uploadClientFavicon);
router.delete('/tenants/:id/branding/favicon',         authenticate, authorize('tenants:update'), ctrl.removeClientFavicon);

// ─── Manual payment queue ─────────────────────────────────────────────────────
router.get('/payments/manual-queue',                   authenticate, authorize('admin:*'),        ctrl.getManualQueue);
router.put('/payments/:id/process',                    authenticate, authorize('admin:*'),        ctrl.processPayment);
router.get('/payments',                                authenticate, authorize('admin:*'),        ctrl.listAllPayments);
router.get('/accounts',                                authenticate, authorize('admin:*'),        ctrl.listAllAccounts);

// ─── Reconciliation ───────────────────────────────────────────────────────────
router.get('/reconciliation',                          authenticate, authorize('admin:*'),        ctrl.listReconciliationExceptions);

// ─── Impersonation ────────────────────────────────────────────────────────────
router.post('/impersonate/:userId',                    authenticate, authorize('admin:*'),        ctrl.impersonateUser);

// ─── On-behalf payment ────────────────────────────────────────────────────────
router.post('/payments/on-behalf',                     authenticate, authorize('admin:*'),        ctrl.createPaymentOnBehalf);

export default router;
