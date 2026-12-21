import { templates } from '../email-templates';
import * as mail from '../email.service';

const mockSend = jest.fn();
const mockVerify = jest.fn();
jest.mock('nodemailer', () => ({
  createTransport: () => ({ verify: () => mockVerify(), sendMail: (message: unknown) => mockSend(message) }),
}));
jest.mock('../../config', () => ({ config: { emailHost: 'smtp.example', emailFrom: 'sender@example.org' } }));
const to = 'learner@example.org';
const name = 'A <B> & C';
beforeEach(async () => {
  mockSend.mockClear();
  await mail.verifyEmailConnection();
});

test.each(['ar', 'en'] as const)('account and grade emails render in %s with escaped names', async (language) => {
  await mail.sendWelcomeEmail(to, name, language);
  await mail.sendAccountApprovedEmail(to, name, language);
  await mail.sendNewGradeEmail(to, name, 'Fatiha', 'A+', language);
  await mail.sendPasswordChangedEmail(to, name, language);
  expect(mockSend).toHaveBeenCalledTimes(4);
  for (const [message] of mockSend.mock.calls) {
    expect(message.to).toBe(to);
    expect(message.html).toContain(`dir="${language === 'ar' ? 'rtl' : 'ltr'}"`);
    expect(message.html).toContain('A &lt;B&gt; &amp; C');
    expect(message.subject).toMatch(language === 'ar' ? /[\u0600-\u06ff]/ : /[A-Za-z]/);
  }
  expect(mockSend.mock.calls[2][0].html).toContain('A+');
});

test.each([
  ['ACCEPTED', 'accepted', 'مقبول'],
  ['REJECTED', 'rejected', 'مرفوض'],
  ['CANCELLED', 'updated', 'محدث'],
])('appointment %s uses matching localized status', async (status, english, arabic) => {
  await mail.sendAppointmentNotification(to, name, status, '2026-05-01', '14:30');
  await mail.sendAppointmentNotification(to, name, status, '2026-05-01', '14:30', 'en');
  const [[ar], [en]] = mockSend.mock.calls;
  expect(ar.subject).toContain(arabic);
  expect(ar.html).toContain(`<strong>${arabic}</strong>`);
  expect(en.html).toContain(`<strong>${english}</strong>`);
  expect(en.text).toContain('2026-05-01 at 14:30');
});

test('approval links are encoded as HTML attributes', () => {
  expect(templates.accountApproved({ name, loginUrl: 'https://example.org/?a=1&b="two"' })).toContain(
    'href="https://example.org/?a=1&amp;b=&quot;two&quot;"'
  );
});

test.each(['ar', 'en'] as const)('reset email includes the same code in plain text and HTML (%s)', async (lang) => {
  await mail.sendPasswordResetEmail(to, 'Ali', 'fixture-code', lang);
  const [[message]] = mockSend.mock.calls;
  expect(message.text).toContain('fixture-code');
  expect(message.html).toContain('<strong>fixture-code</strong>');
  expect(message.subject).toBe(lang === 'ar' ? 'إعادة تعيين كلمة المرور' : 'Password reset request');
});
