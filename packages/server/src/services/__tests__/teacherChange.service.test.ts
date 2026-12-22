import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { PrismaClient } from '@prisma/client';

jest.mock('../../prisma/client', () => ({
  __esModule: true,
  prisma: mockDeep<PrismaClient>(),
}));

import { prisma } from '../../prisma/client';
const mockedPrisma = prisma as unknown as DeepMockProxy<PrismaClient>;

jest.mock('../notification.service', () => ({
  notifyTeacherChangeDecision: jest.fn().mockResolvedValue(undefined),
}));

import { submitTeacherChangeRequest, decideTeacherChangeRequest } from '../teacherChange.service';

beforeEach(() => {
  jest.clearAllMocks();
  // A decision is written inside one transaction; hand it the same mock client.
  mockedPrisma.$transaction.mockImplementation(async (fn: any) => fn(mockedPrisma));
  // By default the atomic claim succeeds: one PENDING request was decided.
  mockedPrisma.teacherChangeRequest.updateMany.mockResolvedValue({ count: 1 } as any);
});

describe('teacherChange.service', () => {
  describe('submitTeacherChangeRequest', () => {
    it('creates request when student has accepted appointment', async () => {
      mockedPrisma.appointment.findFirst.mockResolvedValue({ teacherId: 'teacher-1' } as any);
      mockedPrisma.teacherChangeRequest.findFirst.mockResolvedValue(null);
      mockedPrisma.teacherChangeRequest.create.mockResolvedValue({ id: 'req-1' } as any);

      const result = await submitTeacherChangeRequest('student-1', 'reason');
      expect(result.id).toBe('req-1');
    });

    it('rejects if pending request already exists', async () => {
      mockedPrisma.appointment.findFirst.mockResolvedValue({ teacherId: 'teacher-1' } as any);
      mockedPrisma.teacherChangeRequest.findFirst.mockResolvedValue({ id: 'existing' } as any);

      await expect(submitTeacherChangeRequest('student-1', 'reason')).rejects.toThrow('already have a pending request');
    });
  });

  describe('decideTeacherChangeRequest', () => {
    it('approves a pending request', async () => {
      mockedPrisma.teacherChangeRequest.findUnique.mockResolvedValue({ id: 'req-1', status: 'PENDING' } as any);
      mockedPrisma.teacherChangeRequest.findUniqueOrThrow.mockResolvedValue({
        id: 'req-1',
        status: 'APPROVED',
        studentId: 'student-1',
      } as any);

      const result = await decideTeacherChangeRequest('req-1', 'APPROVE', 'admin-1', 'ADMIN');
      expect(result.status).toBe('APPROVED');
    });

    it('refuses a request that another admin decided in the meantime', async () => {
      // Both admins read the request as PENDING; only the first claim changes a row.
      mockedPrisma.teacherChangeRequest.findUnique.mockResolvedValue({
        id: 'req-1',
        status: 'PENDING',
        studentId: 'student-1',
      } as any);
      mockedPrisma.teacherChangeRequest.updateMany.mockResolvedValue({ count: 0 } as any);

      await expect(
        decideTeacherChangeRequest('req-1', 'APPROVE', 'admin-1', 'ADMIN', undefined, 'teacher-2')
      ).rejects.toMatchObject({ statusCode: 409, message: 'Request already decided' });
      // Nothing is reassigned by the request that lost the race.
      expect(mockedPrisma.user.update).not.toHaveBeenCalled();
      expect(mockedPrisma.appointment.updateMany).not.toHaveBeenCalled();
    });

    it('rejects non-pending request', async () => {
      mockedPrisma.teacherChangeRequest.findUnique.mockResolvedValue({ id: 'req-1', status: 'APPROVED' } as any);

      await expect(decideTeacherChangeRequest('req-1', 'DENY', 'admin-1', 'ADMIN')).rejects.toThrow('already decided');
    });

    it('rejects non-admin caller', async () => {
      mockedPrisma.teacherChangeRequest.findUnique.mockResolvedValue({ id: 'req-1', status: 'PENDING' } as any);

      await expect(decideTeacherChangeRequest('req-1', 'APPROVE', 'teacher-1', 'TEACHER')).rejects.toThrow(
        'Only admins can decide teacher change requests'
      );
    });
  });
});
