import express from 'express';
import {
  getOfferings,
  getOfferingById,
  createOffering,
  updateOfferingSlots,
  updateOfferingStatus,
  deleteOffering,
} from '../controllers/courseOfferingController.js';

const router = express.Router();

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
