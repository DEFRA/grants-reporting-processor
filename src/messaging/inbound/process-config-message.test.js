import { describe, it, expect, vi, beforeEach } from 'vitest'
import { processConfigMessage } from './process-config-message.js'
import * as repo from '#/repositories/reporting-processors-repository.js'
import { getJsonObject } from '#/common/helpers/s3.js'

vi.mock('#/repositories/reporting-processors-repository.js', () => ({
  storeReportingProcessorsDocument: vi.fn(),
  deleteReportingProcessorsDocument: vi.fn(),
  getReportingProcessorsDocument: vi.fn()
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
    const message = ['other/file.txt', 'grant1/1.0.0/reporting/processors.json']
    const attributesWithS3 = { ...defaultAttributes, path: 'my-bucket' }
    const mockContent = [
      {
        name: 'water-management-applications',
        eventType: 'APPLICATION_CREATED',
        columnDefinitions: [{ target: 'crn', source: 'crn', transform: 'handleOptionalAnswerColumn' }]
      }
    ]
    getJsonObject.mockResolvedValueOnce(mockContent)

    await processConfigMessage(message, mockLogger, attributesWithS3, sentTimestamp, mockDb)

    expect(mockLogger.info).toHaveBeenCalledWith(
      'Received new config notification for grant: grant1, version: 1.0.0, status: active'
    )
    expect(mockLogger.info).toHaveBeenCalledWith('Reporting processors file found in config notification')
    expect(getJsonObject).toHaveBeenCalledWith('my-bucket', 'grant1/1.0.0/reporting/processors.json')
    expect(repo.storeReportingProcessorsDocument).toHaveBeenCalledWith(
      {
        grant: 'grant1',
        version: '1.0.0',
        processorsConfigFile: 'grant1/1.0.0/reporting/processors.json',
        processors: mockContent
      },
      mockDb
    )
  })

  it('should log error if validation fails', async () => {
    const message = ['grant1/1.0.0/reporting/processors.json']
    const attributesWithS3 = { ...defaultAttributes, path: 'my-bucket' }
    const invalidContent = { invalid: 'format' }
    getJsonObject.mockResolvedValueOnce(invalidContent)

    await processConfigMessage(message, mockLogger, attributesWithS3, sentTimestamp, mockDb)

    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.any(Error),
      'Unable to process notification for grant: grant1, version: 1.0.0, status: active'
    )
    expect(repo.storeReportingProcessorsDocument).not.toHaveBeenCalled()
  })

  it('should delete reporting processor file if it does NOT exist in message', async () => {
    const message = ['other/file.txt']
    await processConfigMessage(message, mockLogger, defaultAttributes, sentTimestamp, mockDb)

    expect(mockLogger.info).toHaveBeenCalledWith(
      'Received new config notification for grant: grant1, version: 1.0.0, status: active'
    )
    expect(mockLogger.info).toHaveBeenCalledWith(
      'Reporting processors file not found, remove from datastore if previously stored'
    )
    expect(repo.deleteReportingProcessorsDocument).toHaveBeenCalledWith('grant1', mockDb)
  })

  it('should catch and log error if thrown', async () => {
    const message = ['grant1/1.0.0/reporting/processors.json']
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
    const message = ['grant1/0.9.0/reporting/processors.json']
    const attributes = { ...defaultAttributes, version: '0.9.0' }
    repo.getReportingProcessorsDocument.mockResolvedValueOnce({ version: '1.0.0' })

    await processConfigMessage(message, mockLogger, attributes, sentTimestamp, mockDb)

    expect(mockLogger.info).toHaveBeenCalledWith(
      'Received new config notification for grant: grant1, version: 0.9.0, status: active'
    )
    expect(mockLogger.info).toHaveBeenCalledWith(
      'Skipped reporting processors update, downgrading version to remove processors is not supported'
    )
    expect(repo.storeReportingProcessorsDocument).not.toHaveBeenCalled()
    expect(repo.deleteReportingProcessorsDocument).not.toHaveBeenCalled()
    expect(getJsonObject).not.toHaveBeenCalled()
  })

  it('should proceed if incoming version is newer than existing version', async () => {
    const message = ['grant1/1.1.0/reporting/processors.json']
    const attributes = { ...defaultAttributes, version: '1.1.0', path: 'my-bucket' }
    repo.getReportingProcessorsDocument.mockResolvedValueOnce({ version: '1.0.0' })
    const mockContent = [
      {
        name: 'water-management-applications',
        eventType: 'APPLICATION_CREATED',
        columnDefinitions: [{ target: 'crn', source: 'crn', transform: 'handleOptionalAnswerColumn' }]
      }
    ]
    getJsonObject.mockResolvedValueOnce(mockContent)

    await processConfigMessage(message, mockLogger, attributes, sentTimestamp, mockDb)

    expect(repo.storeReportingProcessorsDocument).toHaveBeenCalled()
  })

  it('should proceed if incoming version is same as existing version', async () => {
    const message = ['grant1/1.0.0/reporting/processors.json']
    const attributes = { ...defaultAttributes, version: '1.0.0', path: 'my-bucket' }
    repo.getReportingProcessorsDocument.mockResolvedValueOnce({ version: '1.0.0' })
    const mockContent = [
      {
        name: 'water-management-applications',
        eventType: 'APPLICATION_CREATED',
        columnDefinitions: [{ target: 'crn', source: 'crn', transform: 'handleOptionalAnswerColumn' }]
      }
    ]
    getJsonObject.mockResolvedValueOnce(mockContent)

    await processConfigMessage(message, mockLogger, attributes, sentTimestamp, mockDb)

    expect(repo.storeReportingProcessorsDocument).toHaveBeenCalled()
  })

  it('should proceed if no existing version is found', async () => {
    const message = ['grant1/1.0.0/reporting/processors.json']
    const attributes = { ...defaultAttributes, version: '1.0.0', path: 'my-bucket' }
    repo.getReportingProcessorsDocument.mockResolvedValueOnce(null)
    const mockContent = [
      {
        name: 'water-management-applications',
        eventType: 'APPLICATION_CREATED',
        columnDefinitions: [{ target: 'crn', source: 'crn', transform: 'handleOptionalAnswerColumn' }]
      }
    ]
    getJsonObject.mockResolvedValueOnce(mockContent)

    await processConfigMessage(message, mockLogger, attributes, sentTimestamp, mockDb)

    expect(repo.storeReportingProcessorsDocument).toHaveBeenCalled()
  })

  it('should store reporting processor file if handlerType is missing (optional)', async () => {
    const message = ['grant1/1.0.0/reporting/processors.json']
    const attributesWithS3 = { ...defaultAttributes, path: 'my-bucket' }
    const mockContent = [
      {
        name: 'water-management-applications',
        eventType: 'APPLICATION_CREATED',
        columnDefinitions: [{ target: 'crn', source: 'crn' }]
      }
    ]
    getJsonObject.mockResolvedValueOnce(mockContent)

    await processConfigMessage(message, mockLogger, attributesWithS3, sentTimestamp, mockDb)

    expect(repo.storeReportingProcessorsDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        processors: mockContent
      }),
      mockDb
    )
  })

  it('should store reporting processor file if handlerType is wrapValueWithComma', async () => {
    const message = ['grant1/1.0.0/reporting/processors.json']
    const attributesWithS3 = { ...defaultAttributes, path: 'my-bucket' }
    const mockContent = [
      {
        name: 'water-management-applications',
        eventType: 'APPLICATION_CREATED',
        columnDefinitions: [{ target: 'crn', source: 'crn', transform: 'handleOtherColumns' }]
      }
    ]
    getJsonObject.mockResolvedValueOnce(mockContent)

    await processConfigMessage(message, mockLogger, attributesWithS3, sentTimestamp, mockDb)

    expect(repo.storeReportingProcessorsDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        processors: mockContent
      }),
      mockDb
    )
  })

  it('should log all errors if validation fails for multiple fields', async () => {
    const message = ['grant1/1.0.0/reporting/processors.json']
    const attributesWithS3 = { ...defaultAttributes, path: 'my-bucket' }
    const invalidContent = [
      {
        // name missing
        eventType: 'APPLICATION_CREATED'
        // columnDefinitions missing
      }
    ]
    getJsonObject.mockResolvedValueOnce(invalidContent)

    await processConfigMessage(message, mockLogger, attributesWithS3, sentTimestamp, mockDb)

    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        isJoi: true,
        details: expect.arrayContaining([
          expect.objectContaining({ message: '"[0].name" is required' }),
          expect.objectContaining({ message: '"[0].columnDefinitions" is required' })
        ])
      }),
      'Unable to process notification for grant: grant1, version: 1.0.0, status: active'
    )
    expect(repo.storeReportingProcessorsDocument).not.toHaveBeenCalled()
  })

  it('should fail validation if eventFilterField is present but eventFilterValues is missing', async () => {
    const message = ['grant1/1.0.0/reporting/processors.json']
    const attributesWithS3 = { ...defaultAttributes, path: 'my-bucket' }
    const invalidContent = [
      {
        name: 'water-management-applications',
        eventType: 'APPLICATION_CREATED',
        eventFilterField: 'status',
        columnDefinitions: [{ target: 'crn', source: 'crn' }]
      }
    ]
    getJsonObject.mockResolvedValueOnce(invalidContent)

    await processConfigMessage(message, mockLogger, attributesWithS3, sentTimestamp, mockDb)

    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        isJoi: true,
        details: expect.arrayContaining([
          expect.objectContaining({
            message: '"[0]" contains [eventFilterField] without its required peers [eventFilterValues]'
          })
        ])
      }),
      'Unable to process notification for grant: grant1, version: 1.0.0, status: active'
    )
    expect(repo.storeReportingProcessorsDocument).not.toHaveBeenCalled()
  })

  it('should fail validation if eventFilterValues is present but eventFilterField is missing', async () => {
    const message = ['grant1/1.0.0/reporting/processors.json']
    const attributesWithS3 = { ...defaultAttributes, path: 'my-bucket' }
    const invalidContent = [
      {
        name: 'water-management-applications',
        eventType: 'APPLICATION_CREATED',
        eventFilterValues: ['SUBMITTED'],
        columnDefinitions: [{ target: 'crn', source: 'crn' }]
      }
    ]
    getJsonObject.mockResolvedValueOnce(invalidContent)

    await processConfigMessage(message, mockLogger, attributesWithS3, sentTimestamp, mockDb)

    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        isJoi: true,
        details: expect.arrayContaining([
          expect.objectContaining({
            message: '"[0]" contains [eventFilterValues] without its required peers [eventFilterField]'
          })
        ])
      }),
      'Unable to process notification for grant: grant1, version: 1.0.0, status: active'
    )
    expect(repo.storeReportingProcessorsDocument).not.toHaveBeenCalled()
  })

  it('should pass validation if both eventFilterField and eventFilterValues are present', async () => {
    const message = ['grant1/1.0.0/reporting/processors.json']
    const attributesWithS3 = { ...defaultAttributes, path: 'my-bucket' }
    const validContent = [
      {
        name: 'water-management-applications',
        eventType: 'APPLICATION_CREATED',
        eventFilterField: 'status',
        eventFilterValues: ['SUBMITTED'],
        columnDefinitions: [{ target: 'crn', source: 'crn' }]
      }
    ]
    getJsonObject.mockResolvedValueOnce(validContent)

    await processConfigMessage(message, mockLogger, attributesWithS3, sentTimestamp, mockDb)

    expect(repo.storeReportingProcessorsDocument).toHaveBeenCalled()
  })
})
