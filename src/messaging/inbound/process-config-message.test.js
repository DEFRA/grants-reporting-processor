import { describe, it, expect, vi, beforeEach } from 'vitest'
import { processConfigMessage } from './process-config-message.js'
import * as repo from '#/repositories/reporting-processor-repository.js'
import { getJsonObject } from '#/common/helpers/s3.js'

vi.mock('#/repositories/reporting-processor-repository.js', () => ({
  storeReportingProcessorDocument: vi.fn(),
  deleteReportingProcessorDocument: vi.fn(),
  getReportingProcessorDocument: vi.fn()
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
        version: '1.0.0',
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

  it('should skip update if incoming version is older than existing version', async () => {
    const message = ['grant1/0.9.0/reporting/processor.json']
    const attributes = { ...defaultAttributes, version: '0.9.0' }
    repo.getReportingProcessorDocument.mockResolvedValueOnce({ version: '1.0.0' })

    await processConfigMessage(message, mockLogger, attributes, sentTimestamp, mockDb)

    expect(mockLogger.info).toHaveBeenCalledWith(
      'Received new config notification for grant: grant1, version: 0.9.0, status: active'
    )
    expect(mockLogger.info).toHaveBeenCalledWith('Skipped reporting processor update')
    expect(repo.storeReportingProcessorDocument).not.toHaveBeenCalled()
    expect(repo.deleteReportingProcessorDocument).not.toHaveBeenCalled()
    expect(getJsonObject).not.toHaveBeenCalled()
  })

  it('should proceed if incoming version is newer than existing version', async () => {
    const message = ['grant1/1.1.0/reporting/processor.json']
    const attributes = { ...defaultAttributes, version: '1.1.0', path: 'my-bucket' }
    repo.getReportingProcessorDocument.mockResolvedValueOnce({ version: '1.0.0' })
    getJsonObject.mockResolvedValueOnce({ some: 'config' })

    await processConfigMessage(message, mockLogger, attributes, sentTimestamp, mockDb)

    expect(repo.storeReportingProcessorDocument).toHaveBeenCalled()
  })

  it('should proceed if incoming version is same as existing version', async () => {
    const message = ['grant1/1.0.0/reporting/processor.json']
    const attributes = { ...defaultAttributes, version: '1.0.0', path: 'my-bucket' }
    repo.getReportingProcessorDocument.mockResolvedValueOnce({ version: '1.0.0' })
    getJsonObject.mockResolvedValueOnce({ some: 'config' })

    await processConfigMessage(message, mockLogger, attributes, sentTimestamp, mockDb)

    expect(repo.storeReportingProcessorDocument).toHaveBeenCalled()
  })

  it('should proceed if no existing version is found', async () => {
    const message = ['grant1/1.0.0/reporting/processor.json']
    const attributes = { ...defaultAttributes, version: '1.0.0', path: 'my-bucket' }
    repo.getReportingProcessorDocument.mockResolvedValueOnce(null)
    getJsonObject.mockResolvedValueOnce({ some: 'config' })

    await processConfigMessage(message, mockLogger, attributes, sentTimestamp, mockDb)

    expect(repo.storeReportingProcessorDocument).toHaveBeenCalled()
  })
})
