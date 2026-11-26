import express from 'express';
import {
  getOfferings,
  prepareGermanOfferings,
  getOfferingById,
  createOffering,
  updateOfferingSlots,
  updateOfferingStatus,
  deleteOffering,
  publishTermOfferings,
  unpublishTermOfferings,
  duplicateTermOfferings,
  getDuplicationSource,
} from '../controllers/courseOfferingController.js';
import { ROLES } from '../constants/identity.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';

const router = express.Router();

router.use(requireAuth, requireRoles(ROLES.ADMINISTRATOR));

// FR-27: Publish or Unpublish all offerings for an academic term
router.post('/term/:termId/publish', publishTermOfferings);
router.post('/term/:termId/unpublish', unpublishTermOfferings);

// FR-24: Duplicate offerings from a previous Winter/Spring/Summer term into a target term
router.get('/duplicate/source', getDuplicationSource);
router.post('/duplicate', duplicateTermOfferings);
router.post('/german/prepare', prepareGermanOfferings);

// FR-26: View & Filter Offerings
router.get('/', getOfferings);
router.get('/:id', getOfferingById);

// FR-22 / FR-23: Create Offering
router.post('/', createOffering);

// FR-25: Define schedule slots, capacities, and locations
router.put('/:id/slots', updateOfferingSlots);

// FR-27: Update status (Open / Closed / Cancelled) & details
router.patch('/:id/status', updateOfferingStatus);

// Delete offering
router.delete('/:id', deleteOffering);

export default router;
