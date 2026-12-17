import { SignupAttemptCleanup } from '../src/admin-directory/signup-attempt-cleanup'
import { SignupAttemptRepository } from '../src/admin-directory/signup-attempt.repository'

describe('Signup attempt cleanup', () => {
  it('cleans on startup and periodically without signup traffic, and stops on shutdown', async () => {
    jest.useFakeTimers()
    const deleteExpired = jest.fn().mockResolvedValue(undefined)
    const cleanup = new SignupAttemptCleanup({
      deleteExpired,
    } as unknown as SignupAttemptRepository)
    try {
      cleanup.onModuleInit()
      await Promise.resolve()
      expect(deleteExpired).toHaveBeenCalledTimes(1)
      await jest.advanceTimersByTimeAsync(60_000)
      expect(deleteExpired).toHaveBeenCalledTimes(2)
      cleanup.onModuleDestroy()
      await jest.advanceTimersByTimeAsync(120_000)
      expect(deleteExpired).toHaveBeenCalledTimes(2)
    } finally {
      cleanup.onModuleDestroy()
      jest.useRealTimers()
    }
  })
})
