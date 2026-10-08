import express from 'express';
import Course from '../models/Course.js';
import AcademicTerm from '../models/AcademicTerm.js';
import User from '../models/User.js';

const router = express.Router();

router.get('/courses', async (req, res) => {
  try {
    const courses = await Course.find().sort({ code: 1 });
    res.json({ success: true, data: courses });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get('/terms', async (req, res) => {
  try {
    const terms = await AcademicTerm.find().sort({ termStart: -1 });
    res.json({ success: true, data: terms });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get('/staff', async (req, res) => {
  try {
    const staff = await User.find({
      role: { $in: ['COORDINATOR', 'INSTRUCTOR', 'ADVISOR', 'STAFF', 'ADMIN'] },
    }).select('fullName email role accountStatus');
    res.json({ success: true, data: staff });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;
