import bcrypt from 'bcrypt';
import type mongoose from 'mongoose';
import { getEnv } from '../config/env.js';
import { getIstParts } from '../lib/workingCalendar.js';
import {
  CompanyModel,
  GRIEVANCE_CATEGORIES,
  HolidayModel,
  PackageModel,
  RoutingRuleModel,
  UserModel,
  ensureAllIndexes,
  type UserRole,
} from '../models/index.js';
import { clock } from '../services/clock.js';
import { connectDb, disconnectDb } from './connection.js';

const BCRYPT_ROUNDS = 10;

export const SEED_PASSWORDS = {
  ADMIN: 'Admin@123',
  CONTRACTOR: 'Contractor@123',
  OFFICER: 'Officer@123',
} as const;

async function upsertCompany(code: string, name: string, now: Date) {
  return CompanyModel.findOneAndUpdate(
    { code },
    { $setOnInsert: { code, name, createdAt: now } },
    { upsert: true, new: true },
  );
}

async function upsertPackage(code: string, name: string, description: string, now: Date) {
  return PackageModel.findOneAndUpdate(
    { code },
    { $setOnInsert: { code, name, description, createdAt: now } },
    { upsert: true, new: true },
  );
}

async function upsertUser(params: {
  email: string;
  password: string;
  name: string;
  role: UserRole;
  companyId: mongoose.Types.ObjectId | null;
  now: Date;
}) {
  const existing = await UserModel.findOne({ email: params.email.toLowerCase() });
  if (existing) {
    return existing;
  }

  const passwordHash = await bcrypt.hash(params.password, BCRYPT_ROUNDS);
  return UserModel.findOneAndUpdate(
    { email: params.email.toLowerCase() },
    {
      $setOnInsert: {
        email: params.email.toLowerCase(),
        passwordHash,
        name: params.name,
        role: params.role,
        companyId: params.companyId,
        isActive: true,
        createdAt: params.now,
        updatedAt: params.now,
      },
    },
    { upsert: true, new: true },
  );
}

export async function seedDatabase(): Promise<void> {
  await ensureAllIndexes();
  const now = await clock.now();
  const currentYear = getIstParts(now).year;

  // 1. Companies (2 contractor companies)
  const apex = await upsertCompany('APEX', 'Apex InfraBuild Pvt Ltd', now);
  const bharat = await upsertCompany('BHARAT', 'Bharat Highways & Bridges Ltd', now);

  // 2. Packages (3 road packages)
  const pkg1 = await upsertPackage(
    'PKG-1',
    'Package 1 (Km 0+000 to Km 20+000)',
    'Four-lane stretch 1',
    now,
  );
  const pkg2 = await upsertPackage(
    'PKG-2',
    'Package 2 (Km 20+000 to Km 45+000)',
    'Four-lane stretch 2',
    now,
  );
  const pkg3 = await upsertPackage(
    'PKG-3',
    'Package 3 (Km 45+000 to Km 70+000)',
    'Four-lane stretch 3',
    now,
  );

  // 3. Users: 1 Admin
  await upsertUser({
    email: 'admin@rodic.in',
    password: SEED_PASSWORDS.ADMIN,
    name: 'Portal Administrator',
    role: 'admin',
    companyId: null,
    now,
  });

  // 4 Contractor users (2 per company)
  await upsertUser({
    email: 'contractor1@apex.in',
    password: SEED_PASSWORDS.CONTRACTOR,
    name: 'Ramesh Sharma (Apex)',
    role: 'contractor',
    companyId: apex._id,
    now,
  });
  await upsertUser({
    email: 'contractor2@apex.in',
    password: SEED_PASSWORDS.CONTRACTOR,
    name: 'Neha Verma (Apex)',
    role: 'contractor',
    companyId: apex._id,
    now,
  });
  await upsertUser({
    email: 'contractor1@bharat.in',
    password: SEED_PASSWORDS.CONTRACTOR,
    name: 'Suresh Patel (Bharat)',
    role: 'contractor',
    companyId: bharat._id,
    now,
  });
  await upsertUser({
    email: 'contractor2@bharat.in',
    password: SEED_PASSWORDS.CONTRACTOR,
    name: 'Anita Nair (Bharat)',
    role: 'contractor',
    companyId: bharat._id,
    now,
  });

  // L1 Officers (3)
  const l1Pkg1 = await upsertUser({
    email: 'l1.pkg1@rodic.in',
    password: SEED_PASSWORDS.OFFICER,
    name: 'Arjun Mehta (L1 - Pkg 1)',
    role: 'l1_officer',
    companyId: null,
    now,
  });
  const l1Pkg2 = await upsertUser({
    email: 'l1.pkg2@rodic.in',
    password: SEED_PASSWORDS.OFFICER,
    name: 'Priya Iyer (L1 - Pkg 2)',
    role: 'l1_officer',
    companyId: null,
    now,
  });
  const l1Pkg3 = await upsertUser({
    email: 'l1.pkg3@rodic.in',
    password: SEED_PASSWORDS.OFFICER,
    name: 'Vikram Singh (L1 - Pkg 3)',
    role: 'l1_officer',
    companyId: null,
    now,
  });

  // L2 Officers (2)
  const l2North = await upsertUser({
    email: 'l2.north@rodic.in',
    password: SEED_PASSWORDS.OFFICER,
    name: 'Rajeshwari Rao (L2 - Project Director)',
    role: 'l2_officer',
    companyId: null,
    now,
  });
  const l2South = await upsertUser({
    email: 'l2.south@rodic.in',
    password: SEED_PASSWORDS.OFFICER,
    name: 'Karan Malhotra (L2 - Project Director)',
    role: 'l2_officer',
    companyId: null,
    now,
  });

  // L3 Officers (2)
  const l3Hq1 = await upsertUser({
    email: 'l3.hq1@rodic.in',
    password: SEED_PASSWORDS.OFFICER,
    name: 'Dr. Ashok Kulkarni (L3 - Chief Engineer)',
    role: 'l3_officer',
    companyId: null,
    now,
  });
  const l3Hq2 = await upsertUser({
    email: 'l3.hq2@rodic.in',
    password: SEED_PASSWORDS.OFFICER,
    name: 'Meera Deshmukh (L3 - Chief Engineer)',
    role: 'l3_officer',
    companyId: null,
    now,
  });

  // 4. Holidays for the current year
  const holidayEntries = [
    { mmdd: '01-26', name: 'Republic Day' },
    { mmdd: '03-04', name: 'Holi' },
    { mmdd: '04-03', name: 'Good Friday' },
    { mmdd: '08-15', name: 'Independence Day' },
    { mmdd: '10-02', name: 'Gandhi Jayanti' },
    { mmdd: '10-20', name: 'Dussehra' },
    { mmdd: '11-08', name: 'Diwali' },
    { mmdd: '12-25', name: 'Christmas Day' },
  ];

  for (const h of holidayEntries) {
    const date = `${currentYear}-${h.mmdd}`;
    await HolidayModel.findOneAndUpdate(
      { date },
      { $setOnInsert: { date, name: h.name, year: currentYear, createdAt: now } },
      { upsert: true, new: true },
    );
  }

  // 5. Routing table covering all 7 categories x 3 packages
  const pkgRouting = [
    { pkg: pkg1, l1: l1Pkg1, l2: l2North, l3: l3Hq1 },
    { pkg: pkg2, l1: l1Pkg2, l2: l2North, l3: l3Hq2 },
    { pkg: pkg3, l1: l1Pkg3, l2: l2South, l3: l3Hq2 },
  ];

  for (const { pkg, l1, l2, l3 } of pkgRouting) {
    for (const category of GRIEVANCE_CATEGORIES) {
      const existingActive = await RoutingRuleModel.findOne({
        packageId: pkg._id,
        category,
        isActive: true,
      }).lean();

      if (!existingActive) {
        await RoutingRuleModel.findOneAndUpdate(
          { packageId: pkg._id, category, version: 1 },
          {
            $setOnInsert: {
              packageId: pkg._id,
              category,
              l1OfficerId: l1._id,
              l2OfficerId: l2._id,
              l3OfficerId: l3._id,
              version: 1,
              isActive: true,
              createdAt: now,
            },
          },
          { upsert: true, new: true },
        );
      }
    }
  }
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('seed.ts') || process.argv[1].endsWith('seed.js'));

if (isDirectExecution) {
  const env = getEnv();
  void connectDb(env.MONGO_URI)
    .then(async () => {
      await seedDatabase();
      console.log(JSON.stringify({ event: 'seed_completed' }));
      await disconnectDb();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('Seed failed:', err);
      await disconnectDb();
      process.exit(1);
    });
}
