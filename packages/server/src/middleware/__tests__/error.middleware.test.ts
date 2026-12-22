import { Request, Response, NextFunction } from 'express';
import { AppError, errorHandler } from '../error.middleware';

jest.mock('../../lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn() } }));

import { logger } from '../../lib/logger';

const mockRes = () => ({ headersSent: false, status: jest.fn().mockReturnThis(), json: jest.fn() }) as unknown as Response;
const mockNext = () => jest.fn() as unknown as NextFunction;

describe('errorHandler', () => {
  beforeEach(() => jest.clearAllMocks());

  it('sends the AppError status and message when nothing has been sent yet', () => {
    const res = mockRes();
    const next = mockNext();

    errorHandler(new AppError(409, 'Already decided'), {} as Request, res, next);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: 'Already decided' }));
    expect(next).not.toHaveBeenCalled();
  });

  it('hides the details of an unexpected error behind a 500', () => {
    const res = mockRes();

    errorHandler(new Error('connect ECONNREFUSED db'), {} as Request, res, mockNext());

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: 'Internal server error' }));
    expect(logger.error).toHaveBeenCalled();
  });

  it('hands an error raised after the headers were sent back to Express instead of stalling', () => {
    // Part of the response is already gone: no status or body can be sent any
    // more. Returning silently used to leave the client waiting for the rest.
    const err = new Error('stream aborted');
    const res = { ...mockRes(), headersSent: true } as Response;
    const next = mockNext();

    errorHandler(err, {} as Request, res, next);

    expect(next).toHaveBeenCalledWith(err);
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });
});
