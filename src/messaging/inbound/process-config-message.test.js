import { describe, it, expect, vi, beforeEach } from 'vitest'
import { processConfigMessage } from './process-config-message.js'
import * as repo from '#/repositories/reporting-processor-repository.js'
import { getJsonObject } from '#/common/helpers/s3.js'

vi.mock('#/repositories/reporting-processor-repository.js', () => ({
  storeReportingProcessorDocument: vi.fn(),
  deleteReportingProcessorDocument: vi.fn(),
  getReportingProcessor: vi.fn()
}))

vi.mock('#/common/helpers/s3.js', () => ({
  getJsonObject: vi.fn()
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
    const attributesWithS3 = { ...defaultAttributes, path: 'my-bucket' }
    const mockContent = { some: 'json-content' }
    getJsonObject.mockResolvedValueOnce(mockContent)

    await processConfigMessage(message, mockLogger, attributesWithS3, sentTimestamp, mockDb)

    expect(mockLogger.info).toHaveBeenCalledWith(
      'Received new config notification for grant: grant1, version: 1.0.0, status: active'
    )
    expect(mockLogger.info).toHaveBeenCalledWith('Reporting processor file found')
    expect(getJsonObject).toHaveBeenCalledWith('my-bucket', 'grant1/1.0.0/reporting/processor.json')
    expect(repo.storeReportingProcessorDocument).toHaveBeenCalledWith(
      {
        grant: 'grant1',
        processorConfigFile: 'grant1/1.0.0/reporting/processor.json',
        processor: mockContent
      },
      mockDb
    )
  })

  it('should delete reporting processor file if it does NOT exist in message', async () => {
    const message = ['other/file.txt']
    await processConfigMessage(message, mockLogger, defaultAttributes, sentTimestamp, mockDb)

    expect(mockLogger.info).toHaveBeenCalledWith(
      'Received new config notification for grant: grant1, version: 1.0.0, status: active'
    )
    expect(mockLogger.info).toHaveBeenCalledWith(
      'Reporting processor file not found, remove from datastore if existed in previous versions'
    )
    expect(repo.deleteReportingProcessorDocument).toHaveBeenCalledWith('grant1', mockDb)
  })

  it('should catch and log error if thrown', async () => {
    const message = ['grant1/1.0.0/reporting/processor.json']
    const attributesWithS3 = { ...defaultAttributes, path: 'my-bucket' }
    const error = new Error('S3 Error')
    getJsonObject.mockRejectedValueOnce(error)

    await processConfigMessage(message, mockLogger, attributesWithS3, sentTimestamp, mockDb)

    expect(mockLogger.error).toHaveBeenCalledWith(
      error,
      'Unable to process notification for grant: grant1, version: 1.0.0, status: active'
    )
  })
})
