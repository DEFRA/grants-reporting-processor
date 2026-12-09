import { describe, it, expect, vi, beforeEach } from 'vitest'
import { processConfigMessage } from './process-config-message.js'
import * as repo from '#/repositories/reporting-processor-repository.js'

vi.mock('#/repositories/reporting-processor-repository.js', () => ({
  storeReportingProcessor: vi.fn(),
  deleteReportingProcessor: vi.fn()
}))

describe('processConfigMessage', () => {
  const mockLogger = {
    info: vi.fn(),
    error: vi.fn()
  }

  const mockDb = { collection: vi.fn() }

  const defaultAttributes = {
    grant: 'grant1',
    version: '1.0.0',
    status: 'active'
  }

  const sentTimestamp = '123456789'

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should log message receipt', async () => {
    const message = []
    await processConfigMessage(message, mockLogger, defaultAttributes, sentTimestamp, mockDb)

    expect(mockLogger.info).toHaveBeenCalledWith(
      'Received new config notification for grant: grant1, version: 1.0.0, status: active'
    )
  })

  it('should store reporting processor file if it exists in message', async () => {
    const message = ['other/file.txt', 'grant1/1.0.0/reporting/processor.json']
    await processConfigMessage(message, mockLogger, defaultAttributes, sentTimestamp, mockDb)

    expect(mockLogger.info).toHaveBeenCalledWith('Reporting processor file found, grant: grant1')
    expect(repo.storeReportingProcessor).toHaveBeenCalledWith(
      {
        grant: 'grant1',
        processor: {
          grant: 'grant1',
          file: 'grant1/1.0.0/reporting/processor.json',
          content: { text: 'some content 0.0.3' }
        }
      },
      mockDb
    )
  })

  it('should delete reporting processor file if it does NOT exist in message', async () => {
    const message = ['other/file.txt']
    await processConfigMessage(message, mockLogger, defaultAttributes, sentTimestamp, mockDb)

    expect(mockLogger.info).toHaveBeenCalledWith(
      'Reporting processor file not found, remove from datastore if existed in previous versions, grant: grant1'
    )
    expect(repo.deleteReportingProcessor).toHaveBeenCalledWith('grant1', mockDb)
  })

  it('should catch and log error if thrown', async () => {
    const message = []
    // Cause an error by passing null attributes which will fail destructuring
    await processConfigMessage(message, mockLogger, null, sentTimestamp, mockDb)

    expect(mockLogger.error).toHaveBeenCalledWith(expect.any(TypeError), 'Unable to process Input request:')
  })
})
