import { describe, it, expect, vi, beforeEach } from 'vitest'
import { processConfigMessage } from './process-config-message.js'

describe('processConfigMessage', () => {
  const mockLogger = {
    info: vi.fn(),
    error: vi.fn()
  }

  const defaultAttributes = {
    grant: 'grant1',
    version: '1.0.0',
    status: 'active'
  }

  const mockMessage = { some: 'data' }
  const sentTimestamp = '123456789'

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should log message receipt', async () => {
    await processConfigMessage(mockMessage, mockLogger, defaultAttributes, sentTimestamp)

    expect(mockLogger.info).toHaveBeenCalledWith(
      'Received new config notification for grant: grant1, version: 1.0.0, status: active'
    )
  })

  it('should catch and log error if thrown', async () => {
    // Cause an error by passing null attributes which will fail destructuring
    await processConfigMessage(mockMessage, mockLogger, null, sentTimestamp)

    expect(mockLogger.error).toHaveBeenCalledWith(expect.any(TypeError), 'Unable to process Input request:')
  })
})
