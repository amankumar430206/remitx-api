import { Router } from 'express';
import { authenticate } from '../../shared/middleware/authenticate.js';
import { authorize } from '../../shared/middleware/authorize.js';
import { validateUUID } from '../../shared/middleware/validateUUID.js';
import { receiptUpload } from '../../shared/middleware/receiptUpload.js';
import * as ctrl from './accountRequests.controller.js';

const router = Router();
const review = authorize('account_requests:review');
const create = authorize('accounts:create');

router.get('/review',                     authenticate, review, ctrl.listForReview);
router.get('/collection-accounts',        authenticate, review, ctrl.listCollectionAccounts);
router.put('/collection-accounts',        authenticate, review, ctrl.saveCollectionAccount);
router.delete('/collection-accounts/:id', authenticate, review, validateUUID('id'), ctrl.removeCollectionAccount);

router.get('/quote',         authenticate, create, ctrl.quote);
router.get('/',              authenticate, create, ctrl.listMine);
router.post('/',             authenticate, create, ctrl.create);
router.post('/:id/receipt',  authenticate, create, validateUUID('id'), receiptUpload, ctrl.uploadReceipt);
router.post('/:id/cancel',   authenticate, create, validateUUID('id'), ctrl.cancel);

// Owner or reviewer; checked in the service
router.get('/:id',             authenticate, validateUUID('id'), ctrl.detail);
router.get('/:id/receipt',     authenticate, validateUUID('id'), ctrl.receipt);
router.post('/:id/approve',    authenticate, review, validateUUID('id'), ctrl.approve);
router.post('/:id/reject',     authenticate, review, validateUUID('id'), ctrl.reject);

export default router;
