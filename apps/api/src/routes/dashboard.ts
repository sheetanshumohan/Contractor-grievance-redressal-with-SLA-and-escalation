import { Router } from 'express';
import mongoose from 'mongoose';
import { effectiveStartDate, workingDaysBetween } from '../lib/workingCalendar.js';
import { requireAuth, requireRole, type AuthUser } from '../middleware/auth.js';
import {
  EscalationModel,
  GRIEVANCE_CATEGORIES,
  GrievanceModel,
  HolidayModel,
  UserModel,
  type GrievanceStatus,
} from '../models/index.js';
import { clock } from '../services/clock.js';

const OPEN_DASHBOARD_STATUSES: readonly GrievanceStatus[] = [
  'Submitted',
  'Acknowledged',
  'Under review',
  'Awaiting contractor',
  'Reopened',
];

function buildScopeMatch(user: AuthUser, openOnly: boolean): Record<string, unknown> {
  const match: Record<string, unknown> = {};

  if (openOnly) {
    match.status = { $in: OPEN_DASHBOARD_STATUSES };
    match.breached = false;
  }

  if (user.role === 'l1_officer') {
    match['assignedOfficers.l1'] = new mongoose.Types.ObjectId(user.id);
    if (openOnly) match.currentLevel = 1;
  } else if (user.role === 'l2_officer') {
    match['assignedOfficers.l2'] = new mongoose.Types.ObjectId(user.id);
    if (openOnly) match.currentLevel = 2;
  } else if (user.role === 'l3_officer') {
    match['assignedOfficers.l3'] = new mongoose.Types.ObjectId(user.id);
    if (openOnly) match.currentLevel = 3;
  }

  return match;
}

export function createDashboardRouter(): Router {
  const router = Router();

  router.get(
    ['/', '/summary'],
    requireAuth,
    requireRole('l1_officer', 'l2_officer', 'l3_officer', 'admin'),
    async (req, res, next) => {
      try {
        const user = req.user!;
        const now = await clock.now();
        const holidayDocs = await HolidayModel.find({}, { date: 1 }).lean();
        const holidays = new Set(holidayDocs.map((h) => h.date));

        const openMatch = buildScopeMatch(user, true);
        const allScopeMatch = buildScopeMatch(user, false);

        const [
          openByLevelAgg,
          openByCategoryAgg,
          openGrievanceDates,
          resolvedGrievances,
          breachedCount,
          satisfactionAgg,
        ] = await Promise.all([
          GrievanceModel.aggregate<{ _id: 1 | 2 | 3; count: number }>([
            { $match: openMatch },
            { $group: { _id: '$currentLevel', count: { $sum: 1 } } },
          ]),
          GrievanceModel.aggregate<{ _id: string; count: number }>([
            { $match: openMatch },
            { $group: { _id: '$category', count: { $sum: 1 } } },
          ]),
          GrievanceModel.aggregate<{ _id: mongoose.Types.ObjectId; createdAt: Date }>([
            { $match: openMatch },
            { $project: { createdAt: 1 } },
          ]),
          GrievanceModel.aggregate<{
            _id: mongoose.Types.ObjectId;
            createdAt: Date;
            resolvedAt: Date;
            totalPausedWorkingDays: number;
          }>([
            { $match: { ...allScopeMatch, resolvedAt: { $ne: null } } },
            { $project: { createdAt: 1, resolvedAt: 1, totalPausedWorkingDays: 1 } },
          ]),
          GrievanceModel.countDocuments({ ...allScopeMatch, breached: true }),
          GrievanceModel.aggregate<{ _id: null; count: number; avg: number }>([
            { $match: { ...allScopeMatch, 'satisfactionRating.score': { $ne: null } } },
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                avg: { $avg: '$satisfactionRating.score' },
              },
            },
          ]),
        ]);

        // Open by level
        const openByLevel = { level1: 0, level2: 0, level3: 0, totalOpen: 0 };
        for (const row of openByLevelAgg) {
          if (row._id === 1) openByLevel.level1 = row.count;
          else if (row._id === 2) openByLevel.level2 = row.count;
          else if (row._id === 3) openByLevel.level3 = row.count;
          openByLevel.totalOpen += row.count;
        }

        // Open by category
        const categoryCounts = new Map<string, number>();
        for (const row of openByCategoryAgg) {
          categoryCounts.set(row._id, row.count);
        }
        const openByCategory = GRIEVANCE_CATEGORIES.map((category) => ({
          category,
          count: categoryCounts.get(category) ?? 0,
        }));

        // Ageing buckets in WORKING days (0-7, 8-15, 16-30, 30+)
        const ageingBuckets = {
          '0-7': 0,
          '8-15': 0,
          '16-30': 0,
          '30+': 0,
        };
        for (const g of openGrievanceDates) {
          const startDay = effectiveStartDate(g.createdAt, holidays);
          const age = workingDaysBetween(startDay, now, holidays);
          if (age <= 7) ageingBuckets['0-7'] += 1;
          else if (age <= 15) ageingBuckets['8-15'] += 1;
          else if (age <= 30) ageingBuckets['16-30'] += 1;
          else ageingBuckets['30+'] += 1;
        }

        // Average resolution time in working days (excluding paused working days)
        let totalResolutionDays = 0;
        for (const g of resolvedGrievances) {
          const startDay = effectiveStartDate(g.createdAt, holidays);
          const elapsed = workingDaysBetween(startDay, g.resolvedAt, holidays);
          const netWorkingDays = Math.max(0, elapsed - (g.totalPausedWorkingDays ?? 0));
          totalResolutionDays += netWorkingDays;
        }
        const averageResolutionWorkingDays =
          resolvedGrievances.length === 0
            ? 0
            : Math.round((totalResolutionDays / resolvedGrievances.length) * 100) / 100;

        // Breach rate per officer via MongoDB aggregation
        const officerFilterMatch =
          user.role === 'admin' ? {} : { fromOfficerId: new mongoose.Types.ObjectId(user.id) };

        const [
          l1HandledAgg,
          l2HandledAgg,
          l3HandledAgg,
          escalationsByOfficerAgg,
          ackOverdueByOfficerAgg,
        ] = await Promise.all([
          GrievanceModel.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
            { $match: allScopeMatch },
            { $group: { _id: '$assignedOfficers.l1', count: { $sum: 1 } } },
          ]),
          GrievanceModel.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
            { $match: { ...allScopeMatch, currentLevel: { $gte: 2 } } },
            { $group: { _id: '$assignedOfficers.l2', count: { $sum: 1 } } },
          ]),
          GrievanceModel.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
            { $match: { ...allScopeMatch, currentLevel: 3 } },
            { $group: { _id: '$assignedOfficers.l3', count: { $sum: 1 } } },
          ]),
          EscalationModel.aggregate<{ _id: mongoose.Types.ObjectId; breaches: number }>([
            { $match: officerFilterMatch },
            { $group: { _id: '$fromOfficerId', breaches: { $sum: 1 } } },
          ]),
          GrievanceModel.aggregate<{ _id: mongoose.Types.ObjectId; ackOverdue: number }>([
            {
              $match: {
                ...allScopeMatch,
                status: 'Submitted',
                ackDeadline: { $lt: now },
              },
            },
            {
              $group: {
                _id: {
                  $switch: {
                    branches: [
                      { case: { $eq: ['$currentLevel', 1] }, then: '$assignedOfficers.l1' },
                      { case: { $eq: ['$currentLevel', 2] }, then: '$assignedOfficers.l2' },
                      { case: { $eq: ['$currentLevel', 3] }, then: '$assignedOfficers.l3' },
                    ],
                    default: '$assignedOfficers.l1',
                  },
                },
                ackOverdue: { $sum: 1 },
              },
            },
          ]),
        ]);

        const handledMap = new Map<string, number>();
        for (const group of [l1HandledAgg, l2HandledAgg, l3HandledAgg]) {
          for (const row of group) {
            if (!row._id) continue;
            const idStr = row._id.toString();
            handledMap.set(idStr, (handledMap.get(idStr) ?? 0) + row.count);
          }
        }

        const breachMap = new Map<string, number>();
        for (const row of escalationsByOfficerAgg) {
          if (!row._id) continue;
          breachMap.set(row._id.toString(), row.breaches);
        }

        const ackOverdueMap = new Map<string, number>();
        let ackOverdueCount = 0;
        for (const row of ackOverdueByOfficerAgg) {
          if (!row._id) continue;
          ackOverdueMap.set(row._id.toString(), row.ackOverdue);
          ackOverdueCount += row.ackOverdue;
        }

        const officerIds = new Set<string>([
          ...handledMap.keys(),
          ...breachMap.keys(),
          ...ackOverdueMap.keys(),
        ]);
        if (user.role !== 'admin') {
          // For an officer, scope breachRatePerOfficer to themselves
          for (const id of [...officerIds]) {
            if (id !== user.id) officerIds.delete(id);
          }
        }

        const officers = await UserModel.find(
          { _id: { $in: [...officerIds].map((id) => new mongoose.Types.ObjectId(id)) } },
          { name: 1, role: 1, email: 1 },
        ).lean();

        const breachRatePerOfficer = officers.map((o) => {
          const idStr = o._id.toString();
          const totalHandled = handledMap.get(idStr) ?? 0;
          const breaches = breachMap.get(idStr) ?? 0;
          const ackOverdue = ackOverdueMap.get(idStr) ?? 0;
          const breachRate =
            totalHandled === 0 ? 0 : Math.round((breaches / totalHandled) * 10000) / 100;
          return {
            officerId: idStr,
            name: o.name,
            email: o.email,
            role: o.role,
            totalHandled,
            breaches,
            breachRate,
            ackOverdue,
          };
        });

        const satRow = satisfactionAgg[0];
        const satisfactionSummary = {
          ratedCount: satRow?.count ?? 0,
          averageScore: satRow?.avg ? Math.round(satRow.avg * 100) / 100 : 0,
        };

        res.status(200).json({
          asOf: now.toISOString(),
          openByLevel,
          openByCategory,
          ageingBuckets,
          breachRatePerOfficer,
          averageResolutionTime: {
            resolvedCount: resolvedGrievances.length,
            averageWorkingDays: averageResolutionWorkingDays,
          },
          satisfactionSummary,
          breachedCount,
          ackOverdueCount,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
