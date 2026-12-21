import type { Appointment, PrismaClient, RecurringSlot, User } from '@prisma/client';
import { DeepMockProxy, mockReset } from 'jest-mock-extended';
import { prisma } from '../../prisma/client';
import {
  cancelRecurringSlot,
  createRecurringSlot,
  extendActiveRecurringSlots,
  listRecurringSlots,
  updateRecurringSlot,
} from '../recurring-slot.service';

const db = prisma as unknown as DeepMockProxy<PrismaClient>;
const slot = {
  id: 'weekly',
  studentId: 's',
  teacherId: 't',
  dayOfWeek: 1,
  time: '16:00',
  durationMinutes: 60,
} as RecurringSlot;
beforeEach(() => {
  mockReset(db);
  db.user.findUnique.mockResolvedValue({ role: 'TEACHER' } as User);
  db.recurringSlot.findUnique.mockResolvedValue(slot);
  db.recurringSlot.create.mockResolvedValue(slot);
  db.$transaction.mockImplementation(async (run) => run(db));
  db.appointment.findMany.mockResolvedValue([]);
  db.appointment.create.mockResolvedValue({ id: 'booked' } as Appointment);
});

test('skips conflicting weeks and continues to the end of the eight-week window', async () => {
  db.appointment.findFirst
    .mockResolvedValueOnce({ id: 'duplicate' } as Appointment)
    .mockRejectedValueOnce(new Error('database error'))
    .mockResolvedValue(null);
  const { occurrences } = await createRecurringSlot('s', 't', 1, '16:00');
  expect(occurrences).toHaveLength(8);
  expect(occurrences[0]).toMatchObject({ created: false, skippedReason: expect.stringContaining('already') });
  expect(occurrences[1]).toMatchObject({ created: false, skippedReason: 'Unknown error' });
  expect(occurrences.slice(2).every((o) => o.created && o.date.getDay() === 1)).toBe(true);
  expect(occurrences[7].date.getTime()).toBeGreaterThan(occurrences[0].date.getTime());
});

test.each([-1, 7])('day %i cannot be created or applied to an existing series', async (dayOfWeek) => {
  await expect(createRecurringSlot('s', 't', dayOfWeek, '16:00')).rejects.toMatchObject({ statusCode: 400 });
  await expect(updateRecurringSlot('weekly', 's', 'STUDENT', { dayOfWeek })).rejects.toMatchObject({ statusCode: 400 });
});

test.each([null, { role: 'STUDENT' } as User])('refuses an invalid teacher %j', async (user) => {
  db.user.findUnique.mockResolvedValue(user);
  await expect(createRecurringSlot('s', 't', 1, '16:00')).rejects.toMatchObject({ statusCode: 400 });
});

test.each([
  ['s', 'STUDENT', { studentId: 's' }],
  ['t', 'TEACHER', { teacherId: 't' }],
  ['a', 'ADMIN', {}],
] as const)('%s can manage a visible slot without changing existing bookings', async (id, role, where) => {
  await listRecurringSlots(id, role);
  expect(db.recurringSlot.findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
  await updateRecurringSlot('weekly', id, role, { time: '15:00' });
  await cancelRecurringSlot('weekly', id, role);
  expect(db.recurringSlot.update).toHaveBeenLastCalledWith({ where: { id: 'weekly' }, data: { active: false } });
  expect(db.appointment.updateMany).not.toHaveBeenCalled();
});

test.each([null, slot])('missing and unrelated slots give the same response: %j', async (found) => {
  db.recurringSlot.findUnique.mockResolvedValue(found);
  await expect(cancelRecurringSlot('weekly', 'other', 'STUDENT')).rejects.toMatchObject({ statusCode: 404 });
});

test('rolling extension skips empty series and books one week after the last date', async () => {
  db.recurringSlot.findMany.mockResolvedValue([{ ...slot, id: 'empty' }, slot]);
  db.appointment.findFirst
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ requestedDate: new Date(2026, 5, 1) } as Appointment)
    .mockResolvedValue(null);
  expect(await extendActiveRecurringSlots()).toBe(1);
  expect(db.appointment.create).toHaveBeenCalledWith({
    data: expect.objectContaining({ recurringSlotId: 'weekly', requestedDate: new Date(2026, 5, 8) }),
  });
});
