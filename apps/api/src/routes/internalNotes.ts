import { Router } from 'express';
import mongoose from 'mongoose';
import { canAccessGrievance } from '../lib/access.js';
import { toInternalNoteDto } from '../lib/grievanceDto.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { GrievanceModel, InternalNoteModel } from '../models/index.js';

export function createInternalNotesRouter(): Router {
  const router = Router();

  router.get(
    '/:noteId',
    requireAuth,
    requireRole('l1_officer', 'l2_officer', 'l3_officer', 'admin'),
    async (req, res, next) => {
      try {
        const noteId = String(req.params.noteId);
        if (!mongoose.Types.ObjectId.isValid(noteId)) {
          throw new AppError(400, 'INVALID_ID', 'Invalid note ID');
        }
        const note = await InternalNoteModel.findById(noteId).lean();
        if (!note) {
          throw new AppError(404, 'INTERNAL_NOTE_NOT_FOUND', 'Internal note not found');
        }

        const grievance = await GrievanceModel.findById(note.grievanceId).lean();
        if (!grievance || !canAccessGrievance(req.user!, grievance)) {
          throw new AppError(404, 'INTERNAL_NOTE_NOT_FOUND', 'Internal note not found');
        }

        res.status(200).json({ internalNote: toInternalNoteDto(note) });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
