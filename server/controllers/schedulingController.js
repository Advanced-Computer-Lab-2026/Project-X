import mongoose from 'mongoose';
import ScheduleTemplate from '../models/ScheduleTemplate.js';
import ScheduleTemplateOffering from '../models/ScheduleTemplateOffering.js';

const serverError = (res, error, action) => {
    console.error(`Error while trying to ${action}: ${error.message}`);
    res.status(500).json({
        message: `Something went wrong on the server and we could not ${action}.`,
        hint: 'Please try again in a moment. If it keeps happening, check that the server is connected to MongoDB.',
    });
};

export const createTemplate = async (req, res) => {
    try {
        const { name, description, academicTerm, offerings } = req.body;

        // 1. Validation
        if (!name || !academicTerm || !offerings || !Array.isArray(offerings)) {
            return res.status(400).json({
                message: 'Missing required fields: name, academicTerm, and offerings array are required.',
                hint: 'Ensure you are sending a valid JSON body with all required fields.',
            });
        }

        if (offerings.length === 0) {
            return res.status(400).json({
                message: 'The offerings array cannot be empty.',
                hint: 'Please provide at least one course offering ID.',
            });
        }

        if (!mongoose.isValidObjectId(academicTerm)) {
            return res.status(400).json({
                message: 'The provided academicTerm ID is not a valid MongoDB ObjectId.',
                hint: 'Verify the academic term ID you are using.',
            });
        }

        // Validate every offering ID and normalize them to strings
        const normalizedOfferings = [];
        for (const offId of offerings) {
            if (!mongoose.isValidObjectId(offId)) {
                return res.status(400).json({
                    message: `The offering ID '${offId}' is not a valid MongoDB ObjectId.`,
                    hint: 'Please verify all course offering IDs in the offerings array.',
                });
            }
            normalizedOfferings.push(offId.toString());
        }

        // Check for duplicate ObjectIds in the offerings array
        const uniqueOfferings = [...new Set(normalizedOfferings)];
        if (uniqueOfferings.length !== normalizedOfferings.length) {
            return res.status(400).json({
                message: 'The offerings array contains duplicate course offering IDs.',
                hint: 'Please remove duplicate IDs from the list before submitting.',
            });
        }

        // 2. Create Schedule Template
        const template = await ScheduleTemplate.create({
            name,
            description,
            academicTerm,
        });

        try {
            // 3. Create Template Offerings using insertMany
            const offeringDocs = uniqueOfferings.map(offId => ({
                template: template._id,
                courseOffering: offId
            }));

            await ScheduleTemplateOffering.insertMany(offeringDocs);

            res.status(201).json({
                message: 'Schedule template created successfully.',
                template: {
                    _id: template._id,
                    name: template.name,
                    academicTerm: template.academicTerm,
                    offeringsCount: uniqueOfferings.length
                }
            });
        } catch (offError) {
            // Correction: Manual Rollback Order
            // 1. Delete any offerings that might have been partially created
            await ScheduleTemplateOffering.deleteMany({ template: template._id });
            // 2. Delete the template itself
            await ScheduleTemplate.deleteOne({ _id: template._id });

            if (offError.code === 11000) {
                return res.status(400).json({
                    message: 'One or more of the course offerings are already linked to this template.',
                    hint: 'Check for duplicate course offerings in the request.',
                });
            }
            throw offError;
        }

    } catch (error) {
        // Check for compound index duplicate key error (name + academicTerm)
        if (error.code === 11000) {
            return res.status(400).json({
                message: 'A schedule template with this name already exists for the selected academic term.',
                hint: 'Please provide a different name for the template within this term.',
            });
        }
        serverError(res, error, 'create the schedule template');
    }
};
