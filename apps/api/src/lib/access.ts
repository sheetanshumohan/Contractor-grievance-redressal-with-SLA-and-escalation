import type { AuthUser } from '../middleware/auth.js';
import type { IGrievance } from '../models/index.js';

export function canAccessGrievance(user: AuthUser, grievance: IGrievance): boolean {
  if (user.role === 'admin') {
    return true;
  }
  if (user.role === 'contractor') {
    return user.companyId !== null && grievance.companyId.toString() === user.companyId;
  }
  if (user.role === 'l1_officer') {
    return grievance.currentLevel === 1 && grievance.assignedOfficers.l1.toString() === user.id;
  }
  if (user.role === 'l2_officer') {
    return grievance.currentLevel === 2 && grievance.assignedOfficers.l2.toString() === user.id;
  }
  if (user.role === 'l3_officer') {
    return grievance.currentLevel === 3 && grievance.assignedOfficers.l3.toString() === user.id;
  }
  return false;
}
